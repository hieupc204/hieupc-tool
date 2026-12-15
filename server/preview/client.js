// Script Web Tool chèn vào trang xem trước (AGT-12). Chạy trong trang của dev server, nói chuyện với Web Tool qua postMessage:
// gửi ra console (cảnh báo, lỗi), request mạng, phần tử được chọn (component + file:dòng lấy từ source map);
// nhận vào: bật/tắt chế độ chọn phần tử, vẽ khung chỗ khác khi Kiểm tra UI,
// tìm component trong vùng khoanh và chụp ảnh vùng (góp ý khoanh vùng).
// JS thuần, không qua bước biên dịch nào. Node (test) chỉ lấy các hàm thuần qua globalThis.__webtoolPreviewTest.
(function () {
  'use strict';

  // ---- Source map: tìm vị trí gốc từ vị trí trong code đã biên dịch ----

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  /** Giải một đoạn VLQ base64 thành mảng số */
  function decodeVlq(segment) {
    var out = [];
    var value = 0;
    var shift = 0;
    for (var i = 0; i < segment.length; i++) {
      var digit = B64.indexOf(segment[i]);
      if (digit < 0) return out;
      value += (digit & 31) << shift;
      if (digit & 32) {
        shift += 5;
      } else {
        out.push(value & 1 ? -(value >> 1) : value >> 1);
        value = 0;
        shift = 0;
      }
    }
    return out;
  }

  /**
   * Vị trí gốc của (line, column) trong file đã biên dịch; line tính từ 1, column từ 0.
   * Trả về { source, line } (line tính từ 1) hoặc null.
   */
  function originalPosition(map, line, column) {
    var lines = String(map.mappings || '').split(';');
    var src = 0;
    var oLine = 0;
    var oCol = 0;
    var best = null;
    for (var l = 0; l < lines.length && l < line; l++) {
      var genCol = 0;
      var segs = lines[l] ? lines[l].split(',') : [];
      for (var s = 0; s < segs.length; s++) {
        var v = decodeVlq(segs[s]);
        if (!v.length) continue;
        genCol += v[0];
        if (v.length >= 4) {
          src += v[1];
          oLine += v[2];
          oCol += v[3];
          // Đoạn sau cùng có cột ≤ cột cần tìm trên đúng dòng; không có thì lấy đoạn đầu của dòng
          if (l === line - 1 && (genCol <= column || best === null)) best = { source: map.sources[src], line: oLine + 1 };
        }
      }
    }
    return best;
  }

  /** Khung stack đầu tiên thuộc code của app (bỏ thư viện, code của Vite và của Web Tool) */
  function appFrame(stack) {
    var rows = String(stack || '').split('\n');
    for (var i = 0; i < rows.length; i++) {
      var m = /(?:at\s+([\w$.<>]+)\s+\()?(https?:\/\/[^\s()]+?):(\d+):(\d+)\)?\s*$/.exec(rows[i]) || /^([\w$.<>]*)@(https?:\/\/[^\s()]+?):(\d+):(\d+)$/.exec(rows[i].trim());
      if (!m) continue;
      var url = m[2];
      if (/\/node_modules\/|\/\.vite\/deps\/|\/@vite\/|\/@react-refresh|__webtool_preview/.test(url)) continue;
      return { fn: m[1] || '', url: url, line: Number(m[3]), column: Number(m[4]) };
    }
    return null;
  }

  /** Đường dẫn file trong repo từ URL module của dev server: http://h/src/A.tsx?t=1 → src/A.tsx */
  function fileOfUrl(url) {
    try {
      var p = new URL(url).pathname;
      p = p.replace(/^\/@fs\//, '/');
      return decodeURIComponent(p.replace(/^\//, ''));
    } catch (e) {
      return url;
    }
  }

  if (typeof window === 'undefined') {
    globalThis.__webtoolPreviewTest = { decodeVlq: decodeVlq, originalPosition: originalPosition, appFrame: appFrame, fileOfUrl: fileOfUrl };
    return;
  }
  if (window.__webtoolPreview) return;
  window.__webtoolPreview = true;
  if (window.parent === window) return;

  var root = '';
  /** Origin của proxy (nơi tải script này): trang thiết kế có <base> trỏ nơi khác nên không dùng đường dẫn /… */
  var SELF = document.currentScript && document.currentScript.src ? new URL(document.currentScript.src).origin : '';
  function post(msg) {
    msg.source = 'webtool-preview';
    try {
      window.parent.postMessage(msg, '*');
    } catch (e) {
      /* Trang cha đóng */
    }
  }
  function short(path) {
    if (root && path.indexOf(root + '/') === 0) return path.slice(root.length + 1);
    var i = path.indexOf('/src/');
    return i > 0 && path[0] === '/' ? path.slice(i + 1) : path;
  }

  var maps = {};
  function mapOf(url) {
    var key = url.split('?')[0];
    if (!maps[key]) {
      maps[key] = fetch(url)
        .then(function (r) {
          return r.text();
        })
        .then(function (code) {
          var m = /\/\/[#@] sourceMappingURL=(\S+)\s*$/.exec(code);
          if (!m) return null;
          if (m[1].indexOf('data:') === 0) {
            var b64 = m[1].slice(m[1].indexOf(',') + 1);
            var bin = atob(b64);
            var bytes = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            return JSON.parse(new TextDecoder().decode(bytes));
          }
          return fetch(new URL(m[1], url).href).then(function (r) {
            return r.json();
          });
        })
        .catch(function () {
          return null;
        });
    }
    return maps[key];
  }

  /** file:dòng gốc của một khung stack */
  function locate(frame) {
    if (!frame) return Promise.resolve(null);
    var file = fileOfUrl(frame.url);
    return mapOf(frame.url).then(function (map) {
      var pos = map ? originalPosition(map, frame.line, frame.column - 1) : null;
      if (pos && pos.source) {
        var name = String(pos.source).split('/').pop();
        // Nguồn trong map cùng tên với module thì giữ đường dẫn của module (gọn, tương đối với repo)
        if (file.split('/').pop() !== name) file = short(String(pos.source).replace(/^file:\/\//, ''));
        return { file: short(file), line: pos.line };
      }
      return { file: short(file), line: frame.line };
    });
  }

  // ---- Console ----

  function text(args) {
    var out = [];
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (a instanceof Error) out.push(a.message);
      else if (typeof a === 'string') out.push(a);
      else {
        try {
          out.push(JSON.stringify(a));
        } catch (e) {
          out.push(String(a));
        }
      }
    }
    // Định dạng kiểu printf của React ("%s"): thay lần lượt
    var first = out.shift() || '';
    var rest = out;
    first = first.replace(/%[sdoO]/g, function () {
      return rest.length ? rest.shift() : '';
    });
    return [first].concat(rest).join(' ').slice(0, 600);
  }
  function report(level, message, stack) {
    var entry = { type: 'console', level: level, text: message, at: Date.now(), loc: null };
    locate(appFrame(stack))
      .then(function (loc) {
        entry.loc = loc ? loc.file + ':' + loc.line : null;
        post(entry);
      })
      .catch(function () {
        post(entry);
      });
  }
  ['warn', 'error'].forEach(function (level) {
    var orig = console[level];
    console[level] = function () {
      var err = null;
      for (var i = 0; i < arguments.length; i++) if (arguments[i] instanceof Error) err = arguments[i];
      report(level, text(arguments), (err && err.stack) || new Error().stack);
      return orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function (e) {
    report('error', e.message || 'Lỗi', e.error && e.error.stack ? e.error.stack : e.filename ? e.filename + ':' + e.lineno + ':' + e.colno : '');
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    report('error', 'Promise bị từ chối: ' + (r && r.message ? r.message : String(r)), r && r.stack);
  });

  // ---- Mạng ----

  function net(method, url, status, start) {
    var u = String(url);
    try {
      var parsed = new URL(u, location.href);
      if (parsed.origin === location.origin) u = parsed.pathname + parsed.search;
      if (/\/@vite\/|\/@react-refresh|\/node_modules\/|__webtool_preview|\.(tsx?|jsx?|css|svg|png|woff2?)(\?|$)/.test(parsed.pathname + parsed.search) && parsed.origin === location.origin) return;
    } catch (e) {
      /* URL lạ: giữ nguyên */
    }
    post({ type: 'net', method: String(method || 'GET').toUpperCase(), url: u.slice(0, 300), status: status, ms: Math.round(performance.now() - start), at: Date.now() });
  }
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var start = performance.now();
      var method = (init && init.method) || (input && input.method) || 'GET';
      var url = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
      return origFetch.apply(this, arguments).then(
        function (res) {
          net(method, url, res.status, start);
          return res;
        },
        function (err) {
          net(method, url, 0, start);
          throw err;
        },
      );
    };
  }
  var open = XMLHttpRequest.prototype.open;
  var send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__wt = { method: method, url: url };
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    var xhr = this;
    var start = performance.now();
    if (xhr.__wt)
      xhr.addEventListener('loadend', function () {
        net(xhr.__wt.method, xhr.__wt.url, xhr.status, start);
      });
    return send.apply(this, arguments);
  };

  // ---- Chọn phần tử ----

  function fiberOf(el) {
    for (var k in el) if (k.indexOf('__reactFiber$') === 0 || k.indexOf('__reactInternalInstance$') === 0) return el[k];
    return null;
  }
  function nameOf(type) {
    if (!type) return '';
    if (typeof type === 'function') return type.displayName || type.name || '';
    if (type.render) return type.displayName || type.render.displayName || type.render.name || '';
    if (type.type) return nameOf(type.type);
    return '';
  }
  /** Component và vị trí JSX tạo ra phần tử: data attribute trước, rồi React fiber */
  function sourceOf(el) {
    for (var n = el; n && n.getAttribute; n = n.parentElement) {
      var ds = n.getAttribute('data-source') || n.getAttribute('data-loc');
      var path = n.getAttribute('data-inspector-relative-path');
      if (ds || path) {
        var m = /^(.*?):(\d+)/.exec(ds || '');
        return Promise.resolve({
          component: n.getAttribute('data-component') || n.getAttribute('data-inspector-component') || '',
          file: short(path || (m ? m[1] : ds)),
          line: Number(path ? n.getAttribute('data-inspector-line') : m ? m[2] : 0) || null,
        });
      }
    }
    var fiber = fiberOf(el);
    if (!fiber) return Promise.resolve(null);
    var comp = '';
    for (var f = fiber.return; f; f = f.return) {
      comp = nameOf(f.type);
      if (comp) break;
    }
    // React ≤ 18: _debugSource có sẵn file + dòng gốc
    if (fiber._debugSource && fiber._debugSource.fileName)
      return Promise.resolve({ component: comp, file: short(fiber._debugSource.fileName), line: fiber._debugSource.lineNumber || null });
    // React 19: _debugStack là stack lúc tạo phần tử JSX; tra source map để ra dòng gốc
    var stack = fiber._debugStack && fiber._debugStack.stack;
    var frame = appFrame(stack);
    return locate(frame).then(function (loc) {
      if (frame && frame.fn && !comp) comp = frame.fn;
      return { component: comp, file: loc ? loc.file : null, line: loc ? loc.line : null };
    });
  }
  function selectorOf(el) {
    var parts = [];
    for (var n = el; n && n.nodeType === 1 && parts.length < 5; n = n.parentElement) {
      var s = n.tagName.toLowerCase();
      if (n.id) {
        parts.unshift(s + '#' + n.id);
        break;
      }
      var cls = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
      if (cls.length) s += '.' + cls.join('.');
      parts.unshift(s);
    }
    return parts.join(' > ');
  }
  function labelOf(el) {
    var t = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('alt') || '').trim().replace(/\s+/g, ' ');
    return t.slice(0, 60);
  }

  var picking = false;
  var box = null;
  var tip = null;
  var hovered = null;
  function ensureBox() {
    if (box) return;
    box = document.createElement('div');
    box.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #8b7cf6;background:#8b7cf61a;border-radius:4px;transition:all .05s';
    tip = document.createElement('div');
    tip.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:#1b1a22;color:#e4e2ea;font:12px/1.4 ui-monospace,Menlo,monospace;padding:3px 7px;border-radius:5px;box-shadow:0 4px 14px #0006';
  }
  function show(el) {
    ensureBox();
    var r = el.getBoundingClientRect();
    box.style.left = r.left - 2 + 'px';
    box.style.top = r.top - 2 + 'px';
    box.style.width = r.width + 4 + 'px';
    box.style.height = r.height + 4 + 'px';
    tip.textContent = el.tagName.toLowerCase() + (labelOf(el) ? ' · ' + labelOf(el).slice(0, 30) : '');
    tip.style.left = Math.max(4, r.left) + 'px';
    tip.style.top = Math.max(4, r.top - 26) + 'px';
    if (!box.parentNode) document.documentElement.appendChild(box);
    if (!tip.parentNode) document.documentElement.appendChild(tip);
  }
  function hide() {
    if (box && box.parentNode) box.parentNode.removeChild(box);
    if (tip && tip.parentNode) tip.parentNode.removeChild(tip);
  }
  function onMove(e) {
    if (!picking || !(e.target instanceof Element) || e.target === hovered) return;
    hovered = e.target;
    show(hovered);
  }
  function onClick(e) {
    if (!picking) return;
    e.preventDefault();
    e.stopPropagation();
    var el = e.target instanceof Element ? e.target : hovered;
    if (!el) return;
    setPicking(false);
    sourceOf(el)
      .catch(function () {
        return null;
      })
      .then(function (src) {
        post({
          type: 'picked',
          info: {
            tag: el.tagName.toLowerCase(),
            label: labelOf(el),
            selector: selectorOf(el),
            component: (src && src.component) || '',
            file: (src && src.file) || null,
            line: (src && src.line) || null,
          },
        });
      });
  }
  function onKey(e) {
    if (picking && e.key === 'Escape') {
      setPicking(false);
      post({ type: 'pick-cancel' });
    }
  }
  function setPicking(on) {
    picking = on;
    hovered = null;
    document.documentElement.style.cursor = on ? 'crosshair' : '';
    if (!on) hide();
  }
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('mousedown', function (e) {
    if (picking) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  document.addEventListener('keydown', onKey, true);

  // ---- Khoanh vùng góp ý (AGT-13): vị trí cuộn, component trong vùng, chụp ảnh vùng ----

  var scrollQueued = false;
  function postScroll() {
    scrollQueued = false;
    post({ type: 'scroll', x: Math.round(window.scrollX), y: Math.round(window.scrollY) });
  }
  window.addEventListener(
    'scroll',
    function () {
      if (scrollQueued) return;
      scrollQueued = true;
      requestAnimationFrame(postScroll);
    },
    { passive: true },
  );

  // ---- Kiểm tra UI: khung đánh số chỗ khác người dùng đã khoanh ----

  var marks = [];
  function ownOverlay(el) {
    return el === box || el === tip || marks.indexOf(el) >= 0;
  }
  /** Vẽ khung đánh số lên trang (nằm theo trang, cuộn theo nội dung); mảng rỗng là xoá */
  function drawMarks(list) {
    marks.forEach(function (m) {
      if (m.parentNode) m.parentNode.removeChild(m);
    });
    marks = [];
    (list || []).forEach(function (d) {
      var color = '#7c5cff';
      var m = document.createElement('div');
      m.style.cssText =
        'position:absolute;z-index:2147483645;pointer-events:none;box-sizing:border-box;border:2px solid ' + color + ';border-radius:3px;' +
        (d.on ? 'box-shadow:0 0 0 4px ' + color + '55;background:' + color + '22;' : '');
      m.style.left = Number(d.x) - 3 + 'px';
      m.style.top = Number(d.y) - 3 + 'px';
      m.style.width = Number(d.w) + 6 + 'px';
      m.style.height = Number(d.h) + 6 + 'px';
      var tag = document.createElement('span');
      tag.textContent = String(d.n);
      tag.style.cssText =
        'position:absolute;left:-2px;top:-16px;min-width:14px;height:14px;padding:0 3px;border-radius:7px;background:' + color +
        ';color:#fff;font:700 10px/14px system-ui,sans-serif;text-align:center;';
      m.appendChild(tag);
      document.documentElement.appendChild(m);
      marks.push(m);
    });
  }
  /** Mô tả ngắn một phần tử HTML: select#UrlType.form-select[name=UrlType] "Landing Page" */
  function describe(el) {
    var s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    var cls = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
    if (cls.length) s += '.' + cls.join('.');
    var name = el.getAttribute('name');
    if (name) s += '[name=' + name + ']';
    if (el.disabled) s += '[disabled]';
    var t = el.tagName === 'SELECT' && el.selectedOptions && el.selectedOptions[0] ? el.selectedOptions[0].text : labelOf(el);
    t = String(t || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return t ? s + ' "' + t + '"' : s;
  }
  var CONTROL = /^(INPUT|SELECT|TEXTAREA|BUTTON|A|LABEL|IMG|TABLE)$/;

  /** Component (kèm file:dòng) và phần tử HTML trong vùng; vùng theo px của trang (đã cộng phần cuộn) */
  function region(r) {
    var vx = r.x - window.scrollX;
    var vy = r.y - window.scrollY;
    var all = document.body ? document.body.querySelectorAll('*') : [];
    var inside = [];
    var enclosing = null;
    var enclosingArea = Infinity;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (ownOverlay(el) || /^(SCRIPT|STYLE|NOSCRIPT|svg|path)$/i.test(el.tagName)) continue;
      var q = el.getBoundingClientRect();
      if (!q.width || !q.height) continue;
      var ix = Math.min(q.right, vx + r.w) - Math.max(q.left, vx);
      var iy = Math.min(q.bottom, vy + r.h) - Math.max(q.top, vy);
      if (ix <= 0 || iy <= 0) continue;
      var area = q.width * q.height;
      if (q.left <= vx && q.top <= vy && q.right >= vx + r.w && q.bottom >= vy + r.h) {
        if (area < enclosingArea) {
          enclosing = el;
          enclosingArea = area;
        }
      } else if (ix * iy >= area * 0.6) inside.push({ el: el, area: area });
    }
    // Phần tử nhỏ nhất bao trọn vùng trước, rồi các phần tử lớn nằm trong vùng
    inside.sort(function (a, b) {
      return b.area - a.area;
    });
    var els = (enclosing ? [enclosing] : []).concat(
      inside.slice(0, 40).map(function (x) {
        return x.el;
      }),
    );
    return Promise.all(
      els.map(function (el) {
        return sourceOf(el).catch(function () {
          return null;
        });
      }),
    ).then(function (srcs) {
      // Phần tử HTML: control / phần tử có id trước, bỏ trùng; giúp Claude tìm đúng chỗ trong view khi trang không phải React
      var dom = [];
      var seenDom = {};
      var ranked = els.filter(function (el) {
        return CONTROL.test(el.tagName) || el.id;
      });
      ranked.concat(enclosing ? [enclosing] : []).forEach(function (el) {
        if (dom.length >= 5) return;
        var d = describe(el);
        if (seenDom[d]) return;
        seenDom[d] = true;
        dom.push(d);
      });
      var seen = {};
      var out = [];
      srcs.forEach(function (src) {
        if (!src || (!src.component && !src.file) || out.length >= 6) return;
        var where = src.file ? src.file + (src.line ? ':' + src.line : '') : '';
        var key = src.component || where;
        if (seen[key]) return;
        seen[key] = true;
        out.push(src.component && where ? src.component + ' · ' + where : src.component || where);
      });
      return { els: out, dom: dom };
    });
  }

  var shotLib = null;
  function loadShotLib() {
    if (!shotLib)
      shotLib = new Promise(function (resolve, reject) {
        if (window.html2canvas) return resolve(window.html2canvas);
        var s = document.createElement('script');
        s.src = SELF + '/__webtool_preview_h2c.js';
        s.onload = function () {
          window.html2canvas ? resolve(window.html2canvas) : reject(new Error('Không tải được html2canvas'));
        };
        s.onerror = function () {
          shotLib = null;
          reject(new Error('Không tải được html2canvas'));
        };
        document.head.appendChild(s);
      });
    return shotLib;
  }
  /** Ảnh PNG (data URL) của vùng; null nếu không chụp được */
  function shot(r) {
    return loadShotLib()
      .then(function (h2c) {
        return h2c(document.documentElement, {
          x: r.x,
          y: r.y,
          width: r.w,
          height: r.h,
          scale: 1,
          logging: false,
          useCORS: true,
          ignoreElements: ownOverlay,
        });
      })
      .then(function (canvas) {
        return canvas.toDataURL('image/png');
      })
      .catch(function () {
        return null;
      });
  }

  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || !e.data || e.data.source !== 'webtool') return;
    var d = e.data;
    if (d.type === 'init') {
      root = String(d.root || '');
      postScroll();
    } else if (d.type === 'pick') setPicking(Boolean(d.on));
    else if (d.type === 'scrollTo') window.scrollTo({ top: Math.max(0, Number(d.y) || 0), behavior: 'smooth' });
    else if (d.type === 'marks') drawMarks(d.list);
    else if (d.type === 'region' || d.type === 'shot') {
      var r = { x: Number(d.x) || 0, y: Number(d.y) || 0, w: Number(d.w) || 0, h: Number(d.h) || 0 };
      (d.type === 'region' ? region(r) : shot(r)).then(function (data) {
        post({ type: 'reply', id: d.id, data: data });
      });
    }
  });
  post({ type: 'hello', url: location.pathname + location.search });
})();
