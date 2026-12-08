// Script Web Tool chèn vào trang xem trước (AGT-12). Chạy trong trang của dev server, nói chuyện với Web Tool qua postMessage:
// gửi ra console (cảnh báo, lỗi), request mạng, phần tử được chọn (component + file:dòng lấy từ source map);
// nhận vào: bật/tắt chế độ chọn phần tử, chụp danh sách phần tử để so trước/sau, tô viền phần tử khác.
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

  // ---- So trước / sau: chụp danh sách phần tử có chữ, tô viền phần tử khác ----

  function pathOf(el) {
    var parts = [];
    for (var n = el; n && n !== document.body && n.parentElement; n = n.parentElement) {
      var i = 0;
      for (var s = n; (s = s.previousElementSibling); ) if (s.tagName === n.tagName) i++;
      parts.unshift(n.tagName.toLowerCase() + ':' + i);
    }
    return parts.join('/');
  }
  function snapshot() {
    var out = [];
    var all = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length && out.length < 3000; i++) {
      var el = all[i];
      if (el === box || el === tip || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
      var own = '';
      for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) own += c.nodeValue;
      own = own.trim().replace(/\s+/g, ' ').slice(0, 80);
      var r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      out.push({ path: pathOf(el), text: own, w: Math.round(r.width), h: Math.round(r.height), cls: (el.getAttribute('class') || '').slice(0, 80) });
    }
    return out;
  }
  var marks = [];
  function mark(paths) {
    marks.forEach(function (m) {
      if (m.parentNode) m.parentNode.removeChild(m);
    });
    marks = [];
    var want = {};
    paths.forEach(function (p) {
      want[p] = true;
    });
    var all = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) {
      if (!want[pathOf(all[i])]) continue;
      var r = all[i].getBoundingClientRect();
      var m = document.createElement('div');
      m.style.cssText = 'position:absolute;z-index:2147483645;pointer-events:none;border:2px solid #f2555a;border-radius:3px;';
      m.style.left = r.left + scrollX - 2 + 'px';
      m.style.top = r.top + scrollY - 2 + 'px';
      m.style.width = r.width + 4 + 'px';
      m.style.height = r.height + 4 + 'px';
      document.documentElement.appendChild(m);
      marks.push(m);
    }
  }

  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || !e.data || e.data.source !== 'webtool') return;
    var d = e.data;
    if (d.type === 'init') root = String(d.root || '');
    else if (d.type === 'pick') setPicking(Boolean(d.on));
    else if (d.type === 'snapshot') post({ type: 'snapshot', id: d.id, items: snapshot() });
    else if (d.type === 'mark') mark(d.paths || []);
  });
  post({ type: 'hello', url: location.pathname + location.search });
})();
