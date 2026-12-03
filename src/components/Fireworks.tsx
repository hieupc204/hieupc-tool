import { useEffect, useRef } from 'react';

const COLORS = ['#f0883e', '#3fa9d6', '#8b7cf6', '#2fb99a', '#e5b13d', '#e06c75', '#ffffff'];
/** Tổng thời gian hiệu ứng (ms) */
const DURATION = 5200;
/** Chùm pháo ghép chữ: lúc bắn, thời gian bay tụ thành chữ, giữ chữ, rồi rơi tàn */
const TEXT_LAUNCH = 900;
const TEXT_FORM = 1000;
const TEXT_HOLD = 1300;
const TEXT_FALL = 1100;
const MAX_TEXT_POINTS = 900;
/** Số chùm pháo, cách nhau bao lâu */
const SHELLS = 6;
const SHELL_GAP = 320;
/** Số vị trí cũ giữ lại để vẽ vệt đuôi */
const TRAIL = 10;

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  born: number;
  life: number;
  size: number;
  trail: { x: number; y: number }[];
}

interface Rocket {
  launchAt: number;
  x: number;
  y: number;
  vy: number;
  targetY: number;
  color: string;
  state: 'wait' | 'fly' | 'done';
  trail: { x: number; y: number }[];
}

interface TextSpark {
  x: number;
  y: number;
  /** Điểm của chữ mà hạt bay tới */
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  delay: number;
  trail: { x: number; y: number }[];
}

/** Lấy các điểm tạo thành chữ: vẽ chữ lên canvas ẩn rồi lấy mẫu những ô có mực */
function textPoints(text: string, w: number, h: number): { x: number; y: number; u: number }[] {
  const off = document.createElement('canvas');
  off.width = Math.round(w);
  off.height = Math.round(h);
  const c = off.getContext('2d', { willReadFrequently: true });
  if (!c) return [];
  const family = '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif';
  let size = Math.min(h * 0.3, 260);
  c.font = `900 ${size}px ${family}`;
  const width = c.measureText(text).width;
  if (width > w * 0.8) size *= (w * 0.8) / width;
  c.font = `900 ${size}px ${family}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#fff';
  c.fillText(text, w / 2, h * 0.36);
  const data = c.getImageData(0, 0, off.width, off.height).data;
  // Bước lấy mẫu theo cỡ chữ, nới dần cho tới khi số điểm vừa đủ
  for (let gap = Math.max(4, Math.round(size / 22)); ; gap += 1) {
    const pts: { x: number; y: number; u: number }[] = [];
    for (let y = 0; y < off.height; y += gap) {
      for (let x = 0; x < off.width; x += gap) {
        if (data[(y * off.width + x) * 4 + 3] > 128) pts.push({ x, y, u: 0 });
      }
    }
    if (pts.length <= MAX_TEXT_POINTS || gap > 40) {
      const xs = pts.map((p) => p.x);
      const min = Math.min(...xs);
      const span = Math.max(1, Math.max(...xs) - min);
      for (const p of pts) p.u = (p.x - min) / span;
      return pts;
    }
  }
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/** Vẽ vệt đuôi: đoạn thẳng nối các vị trí cũ, mờ và mảnh dần về phía cuối */
function drawTrail(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], color: string, alpha: number, width: number) {
  for (let i = 1; i < pts.length; i++) {
    const k = i / pts.length;
    ctx.globalAlpha = alpha * k * 0.9;
    ctx.strokeStyle = color;
    ctx.lineWidth = width * k;
    ctx.beginPath();
    ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
    ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
}

/**
 * Pháo hoa bắn khắp màn hình mỗi khi `trigger` tăng (vd. agent xong lượt): pháo bay từ dưới lên kèm vệt
 * sáng, nổ thành chùm hạt to có đuôi rơi dần; có `text` thì thêm một quả nổ ở giữa, hạt bay tụ lại
 * ghép thành chữ, giữ một lúc rồi rơi tàn. Vẽ bằng canvas phủ toàn trang, không bắt chuột; tự tắt sau
 * ~5 giây. Bỏ qua khi người dùng bật giảm chuyển động.
 */
export function Fireworks({ trigger, text }: { trigger: number; text?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (trigger <= 0) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';

    const start = performance.now();
    const scale = Math.min(1.6, Math.max(0.8, Math.min(w, h) / 700));
    const rockets: Rocket[] = Array.from({ length: SHELLS }, (_, i) => ({
      launchAt: start + i * SHELL_GAP,
      x: w * (0.12 + Math.random() * 0.76),
      y: h + 10,
      vy: -(11 + Math.random() * 4) * scale,
      targetY: h * (0.12 + Math.random() * 0.33),
      color: pick(COLORS),
      state: 'wait',
      trail: [],
    }));
    const sparks: Spark[] = [];

    // Quả pháo ghép chữ: bay lên giữa màn hình, nổ, hạt tụ vào các điểm của chữ
    const points = text ? textPoints(text, w, h) : [];
    const cx = w / 2;
    const cy = h * 0.36;
    const textRocket: Rocket | null = points.length
      ? { launchAt: start + TEXT_LAUNCH, x: cx, y: h + 10, vy: -(13 + 2) * scale, targetY: cy, color: '#ffffff', state: 'wait', trail: [] }
      : null;
    let textSparks: TextSpark[] = [];
    let textBurstAt = 0;
    const burstText = (now: number) => {
      textBurstAt = now;
      textSparks = points.map((p) => {
        const angle = Math.random() * Math.PI * 2;
        return {
          x: cx,
          y: cy,
          tx: p.x,
          ty: p.y,
          // Hướng văng ra lúc nổ, để hạt vẽ thành đường cong trước khi về chỗ
          vx: Math.cos(angle) * (60 + Math.random() * 90) * scale,
          vy: Math.sin(angle) * (60 + Math.random() * 90) * scale,
          // Màu chạy dọc theo chữ từ trái sang phải
          color: COLORS[Math.min(COLORS.length - 2, Math.floor(p.u * (COLORS.length - 1)))],
          size: (1.9 + Math.random() * 1.1) * scale,
          delay: Math.random() * 180,
          trail: [],
        };
      });
    };

    const burst = (r: Rocket, now: number) => {
      const n = 110;
      const ring = Math.random() < 0.4; // chùm tròn đều hay chùm tung toé
      for (let k = 0; k < n; k++) {
        const angle = (k / n) * Math.PI * 2 + Math.random() * 0.08;
        const speed = (ring ? 5.2 + Math.random() * 0.8 : 1.5 + Math.random() * 5.5) * scale;
        sparks.push({
          x: r.x,
          y: r.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          color: Math.random() < 0.2 ? pick(COLORS) : r.color,
          born: now,
          life: 1300 + Math.random() * 900,
          size: (2.6 + Math.random() * 1.6) * scale,
          trail: [],
        });
      }
    };

    let frame = 0;
    const tick = (now: number) => {
      ctx.clearRect(0, 0, w, h);
      // Cộng màu chỗ chồng nhau cho sáng như pháo thật
      ctx.globalCompositeOperation = 'lighter';

      for (const r of textRocket ? [...rockets, textRocket] : rockets) {
        if (r.state === 'wait' && now >= r.launchAt) r.state = 'fly';
        if (r.state !== 'fly') continue;
        r.trail.push({ x: r.x, y: r.y });
        if (r.trail.length > TRAIL + 4) r.trail.shift();
        r.y += r.vy;
        r.vy *= 0.985;
        r.x += Math.sin((now - r.launchAt) / 60) * 0.4; // lắc nhẹ khi bay
        drawTrail(ctx, [...r.trail, { x: r.x, y: r.y }], r.color, 0.9, 3.2 * scale);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(r.x, r.y, 2.6 * scale, 0, Math.PI * 2);
        ctx.fill();
        if (r.y <= r.targetY || r.vy > -2) {
          r.state = 'done';
          if (r === textRocket) {
            r.y = cy;
            burstText(now);
          } else burst(r, now);
        }
      }

      // Hạt ghép chữ: văng ra rồi cong về đúng điểm của chữ, giữ (lấp lánh), rồi rơi tàn
      if (textSparks.length) {
        const t = now - textBurstAt;
        for (const p of textSparks) {
          const local = Math.max(0, t - p.delay);
          let alpha = 1;
          p.trail.push({ x: p.x, y: p.y });
          if (p.trail.length > TRAIL) p.trail.shift();
          if (local < TEXT_FORM) {
            const k = easeOutCubic(local / TEXT_FORM);
            // Đường cong: từ tâm nổ, lệch theo hướng văng, về điểm của chữ (lệch giảm dần về 0)
            const bend = Math.sin(Math.PI * k) * (1 - k * 0.3);
            p.x = cx + (p.tx - cx) * k + p.vx * bend;
            p.y = cy + (p.ty - cy) * k + p.vy * bend;
          } else if (local < TEXT_FORM + TEXT_HOLD) {
            p.x = p.tx;
            p.y = p.ty;
            p.trail = [];
            alpha = Math.random() < 0.06 ? 0.45 : 1;
          } else {
            const f = (local - TEXT_FORM - TEXT_HOLD) / TEXT_FALL;
            if (f >= 1) continue;
            if (f < 0.02) {
              p.vx = (Math.random() - 0.5) * 0.8;
              p.vy = Math.random() * 0.5;
            }
            p.vy += 0.09 * scale;
            p.x += p.vx;
            p.y += p.vy;
            alpha = 1 - f;
          }
          if (p.trail.length > 1) drawTrail(ctx, [...p.trail, { x: p.x, y: p.y }], p.color, alpha * 0.8, p.size);
          ctx.fillStyle = p.color;
          ctx.globalAlpha = alpha * 0.22;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      for (const p of sparks) {
        const age = now - p.born;
        if (age > p.life) continue;
        p.trail.push({ x: p.x, y: p.y });
        if (p.trail.length > TRAIL) p.trail.shift();
        p.vx *= 0.975;
        p.vy = p.vy * 0.975 + 0.075 * scale; // trọng lực
        p.x += p.vx;
        p.y += p.vy;
        const fade = 1 - age / p.life;
        // Nhấp nháy nhẹ lúc sắp tàn
        const alpha = fade < 0.3 && Math.random() < 0.3 ? fade * 0.3 : fade;
        drawTrail(ctx, [...p.trail, { x: p.x, y: p.y }], p.color, alpha, p.size);
        // Quầng sáng mờ quanh đầu hạt rồi lõi đặc
        ctx.fillStyle = p.color;
        ctx.globalAlpha = alpha * 0.25;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (now - start < DURATION) frame = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, w, h);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, w, h);
    };
  }, [trigger, text]);

  return <canvas ref={canvasRef} className="fireworks" aria-hidden="true" />;
}
