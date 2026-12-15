import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

// Unit test khoanh vùng góp ý trên Xem trước (AGT-13). Chạy: npm test
// Phiên terminal (gửi tin cho claude) và transcript được thay bằng bản giả; repo git tạo trong thư mục tạm.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-ann-'));
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
after(() => rmSync(tmp, { recursive: true, force: true }));

const ann = await import('./annotations.ts');
// Không chờ transcript thật trong test
ann.annotationIO.wait = async () => {};

function makeRepo(): string {
  const root = mkdtempSync(path.join(tmp, 'repo-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim();
}

const area = (over: object = {}) => ({ w: 1280, x: 812, y: 210, wd: 230, ht: 280, text: 'Phân trang sát mép bảng', tags: [], els: ['UrlTable · src/UrlTable.tsx:73'], ...over });
/** PNG 1×1 */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('AGT-13 Khoanh vùng góp ý', () => {
  test('AGT-13 ô trống mà có nhãn thì lấy nhãn làm nội dung; trống cả hai thì không cho lưu', () => {
    assert.equal(ann.cleanInput(area({ text: '  ', tags: ['Màu sắc', 'Khoảng cách', 'lạ'] })).text, 'Màu sắc, Khoảng cách');
    assert.throws(() => ann.cleanInput(area({ text: '', tags: [] })), /Ghi một câu ngắn/);
  });

  test('AGT-13 khung nhỏ hơn 12×12 px hoặc thiết bị lạ thì từ chối', () => {
    assert.throws(() => ann.cleanInput(area({ wd: 8 })), /quá nhỏ/);
    assert.throws(() => ann.cleanInput(area({ w: 1024 })), /Thiết bị/);
  });

  test('AGT-13 tin gửi Claude: đủ số #, vùng, component, ảnh, góp ý', () => {
    const list = [
      { id: 1, n: 1, route: '/url', w: 1280, x: 812, y: 210, wd: 230, ht: 280, text: 'Cách ra 16px', tags: ['Khoảng cách'], els: ['UrlTable · src/UrlTable.tsx:73'], st: 'd', shot: '.claude/annotations/2026-12-09/ann-1.png', createdAt: 0 },
      { id: 2, n: 2, route: '/url', w: 390, x: 10, y: 20, wd: 100, ht: 40, text: 'Nút to hơn', tags: [], els: [], st: 'd', createdAt: 0 },
    ] as const;
    const text = ann.annotationsPrompt(list.map((a) => ({ ...a, tags: [...a.tags], els: [...a.els] })), '/url', { w: 1280, h: 800 });
    assert.match(text, /^Sửa giao diện theo 2 góp ý khoanh vùng trên \/url \(Desktop 1280×800\)\./);
    assert.match(text, /tìm và đọc quy ước giao diện/);
    assert.match(text, /#1 \[Khoảng cách\] Vùng x=812 y=210 230×280px\n {3}Component: UrlTable · src\/UrlTable\.tsx:73\n {3}Ảnh: \.claude\/annotations\/2026-12-09\/ann-1\.png\n {3}Góp ý: Cách ra 16px/);
    assert.match(text, /#2 Vùng x=10 y=20 100×40px · Điện thoại 390px\n {3}Ảnh: \(không chụp được/);
    assert.match(text, /trả lời theo từng số #/);
  });

  test('AGT-13 tin gửi dặn theo quy ước repo: liệt kê tài liệu giao diện tìm thấy, kèm phần tử HTML trong vùng', async () => {
    const root = makeRepo();
    for (const f of ['docs/frontend/fpt-design-system.md', 'docs/frontend/ui-conventions.md', 'docs/conventions/form-input-size.md', 'docs/features/URL/ui-spec.md', 'docs/BUSINESS.md', 'DESIGN_SYSTEM.md']) {
      execFileSync('mkdir', ['-p', path.dirname(path.join(root, f))]);
      writeFileSync(path.join(root, f), '#');
    }
    const docs = await ann.uiDocsOf(root);
    assert.deepEqual(docs, ['DESIGN_SYSTEM.md', 'docs/conventions/form-input-size.md', 'docs/frontend/fpt-design-system.md', 'docs/frontend/ui-conventions.md']);
    const a = { id: 1, n: 1, route: '/', w: 1280 as const, x: 1, y: 2, wd: 30, ht: 40, text: 'Dropdown chưa đúng', tags: [], els: [], dom: ['select#UrlType.form-select "Landing Page"', 'label.form-label "Thuộc loại"'], st: 'd' as const, createdAt: 0 };
    const text = ann.annotationsPrompt([a], '/', { w: 1280, h: 800 }, docs);
    assert.match(text, /đọc quy ước giao diện của repo: DESIGN_SYSTEM\.md, docs\/conventions\/form-input-size\.md/);
    assert.match(text, /dropdown thì dùng select chuẩn của repo/);
    assert.match(text, /hỏi lại, đừng đoán/);
    assert.match(text, /Phần tử trong vùng: select#UrlType\.form-select "Landing Page" · label\.form-label "Thuộc loại"/);
    assert.deepEqual(ann.cleanInput(area({ dom: ['a', 1] })).dom, ['a']);
  });

  test('AGT-13 câu trả lời cuối: lấy từ hook Stop nếu có; transcript chưa ghi xong thì đọc lại', async () => {
    const root = makeRepo();
    ann.annotationIO.ask = async () => 'sent';
    await ann.saveAnnotation(root, '/', area({ text: 'X' }), null);
    await ann.sendAnnotations(root, '/', { session: 'pty-8' });
    assert.equal(await ann.onAnnotationTurnDone('pty-8', '**#1** Đã đổi sang Select2 (_UrlFormPartial.cshtml:118)'), 1);
    assert.equal((await ann.listAnnotations(root, '/'))[0].reply, 'Đã đổi sang Select2 (_UrlFormPartial.cshtml:118)');

    // Không có câu từ hook: lần đọc đầu còn câu giữa lượt, lần sau mới có câu trả lời theo số
    await ann.saveAnnotation(root, '/', area({ text: 'Y' }), null);
    await ann.sendAnnotations(root, '/', { session: 'pty-9' });
    const transcript = path.join(tmp, 'transcript-late.jsonl');
    const line = (id: string, text: string) => `${JSON.stringify({ type: 'assistant', message: { id, content: [{ type: 'text', text }] } })}\n`;
    writeFileSync(transcript, line('m1', 'Kiểm tra namespace PageTypes.'));
    ann.annotationIO.transcriptOf = () => transcript;
    let waits = 0;
    ann.annotationIO.wait = async () => {
      if (++waits === 2) writeFileSync(transcript, line('m1', 'Kiểm tra namespace PageTypes.') + line('m2', '#2 Đã sửa dropdown'));
    };
    try {
      await ann.onAnnotationTurnDone('pty-9');
    } finally {
      ann.annotationIO.wait = async () => {};
    }
    assert.equal((await ann.listAnnotations(root, '/'))[1].reply, 'Đã sửa dropdown');
  });

  test('AGT-13 tách câu trả lời theo từng số #', () => {
    const r = ann.splitReplies('Đã sửa xong:\n\n**#1** Cách phân trang 16px (UrlTable.tsx:73)\n- #2: Nút cao 40px\nhết.\n#3. ');
    assert.equal(r.get(1), 'Cách phân trang 16px (UrlTable.tsx:73)');
    assert.equal(r.get(2), 'Nút cao 40px hết.');
    assert.equal(r.has(3), false);
  });

  test('AGT-13 góp ý ở chỗ cũ .webtool/annotations được chuyển sang .claude/annotations', async () => {
    const root = makeRepo();
    const old = path.join(root, '.webtool', 'annotations');
    mkdirSync(path.join(old, '2026-12-01'), { recursive: true });
    writeFileSync(path.join(old, '2026-12-01', 'ann-1.png'), 'x');
    const item = { id: 1, n: 1, route: '/url', ...area(), st: 'd', shot: '.webtool/annotations/2026-12-01/ann-1.png', at: Date.now() };
    writeFileSync(path.join(old, 'annotations.json'), JSON.stringify({ seq: 1, routes: { '/url': [item] } }));
    const items = await ann.listAnnotations(root, '/url');
    assert.equal(items.length, 1);
    assert.equal(items[0].shot, '.claude/annotations/2026-12-01/ann-1.png');
    assert.ok(existsSync(path.join(root, items[0].shot!)));
    assert.equal(existsSync(path.join(root, '.webtool')), false);
  });

  test('AGT-13 lưu, sửa, xoá, đánh lại số; ảnh chụp ghi vào .claude/annotations và bỏ qua khỏi git', async () => {
    const root = makeRepo();
    let items = await ann.saveAnnotation(root, '/url', area(), PNG);
    items = await ann.saveAnnotation(root, '/url', area({ x: 10, text: 'Thứ hai' }), null);
    items = await ann.saveAnnotation(root, '/url', area({ x: 20, text: 'Thứ ba' }), null);
    assert.deepEqual(
      items.map((a) => [a.n, a.text, a.st]),
      [
        [1, 'Phân trang sát mép bảng', 'd'],
        [2, 'Thứ hai', 'd'],
        [3, 'Thứ ba', 'd'],
      ],
    );
    assert.match(items[0].shot ?? '', /^\.claude\/annotations\/\d{4}-\d{2}-\d{2}\/ann-1\.png$/);
    assert.ok(existsSync(path.join(root, items[0].shot!)));
    assert.equal(items[1].shot, undefined);
    // Thư mục góp ý không vào git
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }), '');

    // Sửa chỉ đổi nội dung và nhãn, khung giữ nguyên
    items = await ann.saveAnnotation(root, '/url', { ...area({ x: 999, text: 'Đã sửa câu', tags: ['Màu sắc'] }), id: items[1].id });
    assert.equal(items[1].text, 'Đã sửa câu');
    assert.deepEqual(items[1].tags, ['Màu sắc']);
    assert.equal(items[1].x, 10);

    items = await ann.deleteAnnotation(root, '/url', items[0].id);
    assert.deepEqual(
      items.map((a) => [a.n, a.text]),
      [
        [1, 'Đã sửa câu'],
        [2, 'Thứ ba'],
      ],
    );
    // Route khác không lẫn
    assert.deepEqual(await ann.listAnnotations(root, '/khac'), []);
    assert.equal((await ann.listAnnotations(root, '/url')).length, 2);
  });

  test('AGT-13 gửi n góp ý thành một tin vào phiên đích; lượt claude xong thì thành Đã sửa kèm câu trả lời theo số #', async () => {
    const root = makeRepo();
    await ann.saveAnnotation(root, '/url', area({ text: 'Một' }), null);
    await ann.saveAnnotation(root, '/url', area({ x: 50, text: 'Hai', els: [] }), null);
    const sent: [string, string][] = [];
    ann.annotationIO.ask = async (session, text) => {
      sent.push([session, text]);
      return 'sent';
    };
    const transcript = path.join(tmp, 'transcript.jsonl');
    ann.annotationIO.transcriptOf = () => transcript;

    const r = await ann.sendAnnotations(root, '/url', { session: 'pty-1', target: 'Agent URL-001', viewport: { w: 1280, h: 800 } });
    assert.equal(r.sent, 2);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], 'pty-1');
    assert.match(sent[0][1], /#1 .*\n[\s\S]*#2 /);
    assert.deepEqual(
      r.list.map((a) => [a.st, a.target]),
      [
        ['s', 'Agent URL-001'],
        ['s', 'Agent URL-001'],
      ],
    );
    await assert.rejects(ann.sendAnnotations(root, '/url', { session: 'pty-1' }), /Chưa có góp ý nháp/);
    // Đang sửa thì không xoá được
    await assert.rejects(ann.deleteAnnotation(root, '/url', r.list[0].id), /đang sửa/);

    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: '#1 Đã sửa UrlTable.tsx:73\n#2 Đã sửa UrlPage.tsx:41' }] } })}\n`);
    assert.equal(await ann.onAnnotationTurnDone('pty-khac'), 0);
    assert.equal(await ann.onAnnotationTurnDone('pty-1'), 2);
    const done = await ann.listAnnotations(root, '/url');
    assert.deepEqual(
      done.map((a) => [a.st, a.reply]),
      [
        ['f', 'Đã sửa UrlTable.tsx:73'],
        ['f', 'Đã sửa UrlPage.tsx:41'],
      ],
    );
    const stored = JSON.parse(readFileSync(path.join(root, '.claude', 'annotations', 'annotations.json'), 'utf8'));
    assert.equal(stored.routes['/url'].length, 2);
  });

  test('AGT-13 không có câu trả lời theo số: góp ý nhận câu trả lời chung; đã sửa quá 1 ngày thì ẩn', async () => {
    const root = makeRepo();
    await ann.saveAnnotation(root, '/', area(), null);
    ann.annotationIO.ask = async () => 'started';
    const transcript = path.join(tmp, 'transcript2.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'Đã chỉnh lại khoảng cách.' }] } })}\n`);
    ann.annotationIO.transcriptOf = () => transcript;
    assert.equal((await ann.sendAnnotations(root, '/', { session: 'pty-2' })).started, true);
    await ann.onAnnotationTurnDone('pty-2');
    assert.equal((await ann.listAnnotations(root, '/'))[0].reply, 'Đã chỉnh lại khoảng cách.');

    const now = ann.annotationIO.now;
    ann.annotationIO.now = () => Date.now() + 25 * 3600 * 1000;
    try {
      assert.deepEqual(await ann.listAnnotations(root, '/'), []);
    } finally {
      ann.annotationIO.now = now;
    }
  });

  test('AGT-13 góp ý kẹt ở đang sửa (gửi nhầm chỗ) đưa về nháp được để gửi lại', async () => {
    const root = makeRepo();
    await ann.saveAnnotation(root, '/', area(), null);
    ann.annotationIO.ask = async () => 'sent';
    const { list } = await ann.sendAnnotations(root, '/', { session: 'pty-3', target: 'Phiên chính' });
    const back = await ann.resetAnnotation(root, '/', list[0].id);
    assert.equal(back[0].st, 'd');
    assert.equal(back[0].session, undefined);
    assert.equal(back[0].target, undefined);
    // Lượt của phiên cũ xong cũng không đổi góp ý đã về nháp
    assert.equal(await ann.onAnnotationTurnDone('pty-3'), 0);
    assert.equal((await ann.sendAnnotations(root, '/', { session: 'pty-4' })).sent, 1);
  });

  test('AGT-13 gửi vào phiên chưa chạy claude: shell rảnh thì mở claude kèm yêu cầu, chương trình khác thì báo lỗi', async () => {
    const { askClaude, askIO, shellQuote } = await import('../parallel/ask.ts');
    const saved = { ...askIO };
    const written: string[] = [];
    askIO.write = (_id, data) => {
      written.push(data);
      return true;
    };
    askIO.agentOf = () => null;
    try {
      askIO.foreground = () => '/bin/zsh';
      assert.equal(await askClaude('pty-x', "Sửa nút 'Tạo URL'"), 'started');
      assert.equal(written[0], `\x1b[200~claude 'Sửa nút '\\''Tạo URL'\\'''\x1b[201~`);
      assert.equal(shellQuote("a'b"), `'a'\\''b'`);

      askIO.foreground = () => 'npm';
      await assert.rejects(askClaude('pty-x', 'Sửa'), /đang chạy "npm"/);

      // Claude đang chạy (hook đã báo): dán thẳng vào claude như cũ
      written.length = 0;
      askIO.foreground = () => 'claude';
      assert.equal(await askClaude('pty-x', 'Sửa tiếp'), 'sent');
      assert.equal(written[0], '\x1b[200~Sửa tiếp\x1b[201~');
    } finally {
      Object.assign(askIO, saved);
    }
  });

  test('AGT-13 đã sửa mà chưa ổn: góp ý thêm, quay về nháp, gửi lại kèm câu trả lời lần trước; ảnh chụp mới thay ảnh cũ', async () => {
    const root = makeRepo();
    await ann.saveAnnotation(root, '/', area({ text: 'Dropdown chỉ 1 option' }), PNG);
    const sent: string[] = [];
    ann.annotationIO.ask = async (_s, text) => {
      sent.push(text);
      return 'sent';
    };
    const transcript = path.join(tmp, 'transcript-fu.jsonl');
    ann.annotationIO.transcriptOf = () => transcript;
    const [a] = (await ann.sendAnnotations(root, '/', { session: 'pty-5' })).list;
    // Chưa sửa xong thì chưa góp ý thêm được
    await assert.rejects(ann.followUpAnnotation(root, '/', a.id, 'thêm'), /đã sửa xong/);
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { id: 'f1', content: [{ type: 'text', text: '#1 Thêm nút xoá ở UrlForm.cshtml:20' }] } })}\n`);
    await ann.onAnnotationTurnDone('pty-5');

    await assert.rejects(ann.followUpAnnotation(root, '/', a.id, '  '), /Ghi một câu ngắn/);
    const [b] = await ann.followUpAnnotation(root, '/', a.id, 'Vẫn chưa disable khi 1 option', PNG);
    assert.equal(b.st, 'd');
    assert.equal(b.reply, undefined);
    assert.deepEqual(b.thread, [
      { who: 'claude', text: 'Thêm nút xoá ở UrlForm.cshtml:20' },
      { who: 'me', text: 'Vẫn chưa disable khi 1 option' },
    ]);
    assert.match(b.shot ?? '', /ann-\d+-2\.png$/);
    assert.ok(existsSync(path.join(root, b.shot!)));

    await ann.sendAnnotations(root, '/', { session: 'pty-5' });
    assert.match(sent[1], /Góp ý: Dropdown chỉ 1 option\n {3}Lần trước Claude đã sửa: Thêm nút xoá ở UrlForm\.cshtml:20\n {3}Chưa ổn, góp ý thêm: Vẫn chưa disable khi 1 option/);
  });

  test('AGT-13 xoá được góp ý đã sửa (từng cái hoặc tất cả), góp ý nháp và đang sửa giữ nguyên', async () => {
    const root = makeRepo();
    await ann.saveAnnotation(root, '/', area({ text: 'A' }), null);
    await ann.saveAnnotation(root, '/', area({ text: 'B' }), null);
    ann.annotationIO.ask = async () => 'sent';
    const transcript = path.join(tmp, 'transcript-cl.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { id: 'c1', content: [{ type: 'text', text: 'Xong' }] } })}\n`);
    ann.annotationIO.transcriptOf = () => transcript;
    await ann.sendAnnotations(root, '/', { session: 'pty-6' });
    await ann.onAnnotationTurnDone('pty-6');
    await ann.saveAnnotation(root, '/', area({ text: 'C' }), null);
    await ann.saveAnnotation(root, '/', area({ text: 'D' }), null);
    await ann.sendAnnotations(root, '/', { session: 'pty-7' });
    await ann.saveAnnotation(root, '/', area({ text: 'E' }), null);
    let items = await ann.listAnnotations(root, '/');
    assert.deepEqual(items.map((a) => a.st).join(''), 'ffssd');

    items = await ann.deleteAnnotation(root, '/', items[0].id);
    assert.deepEqual(items.map((a) => [a.n, a.text, a.st]), [[1, 'B', 'f'], [2, 'C', 's'], [3, 'D', 's'], [4, 'E', 'd']]);
    items = await ann.clearFixed(root, '/');
    assert.deepEqual(items.map((a) => [a.n, a.text]), [[1, 'C'], [2, 'D'], [3, 'E']]);
  });

  test('AGT-13 chỉ ghi vào repo git, đường dẫn trang phải bắt đầu bằng /', async () => {
    const plain = mkdtempSync(path.join(tmp, 'plain-'));
    await assert.rejects(ann.saveAnnotation(plain, '/', area(), null), /không phải repo git/);
    await assert.rejects(ann.listAnnotations('tuong-doi', '/'), /Thiếu thư mục repo/);
    await assert.rejects(ann.listAnnotations(makeRepo(), 'url'), /Đường dẫn trang/);
  });

  test('AGT-13 Kiểm tra UI chưa khoanh chỗ nào: nhờ Claude so cả trang với bản thiết kế, kèm link, ảnh chụp, dặn theo design system', async () => {
    const root = makeRepo();
    const sent: string[] = [];
    ann.annotationIO.ask = async (_s, text) => {
      sent.push(text);
      return 'started';
    };
    const design = 'https://min-t-design.github.io/fptcms/FPT%20CMS%20Admin.dc.html#module=urls';
    const r = await ann.askCompare(root, { session: 'pty-1', before: design, page: 'localhost:5173/urls', route: '/urls', viewport: { w: 1280, h: 800 }, shot: PNG });
    assert.deepEqual([r.sent, r.started], [0, true]);
    assert.match(sent[0], /^So giao diện trang \/urls đang làm với bản thiết kế, rồi sửa cho khớp \(Desktop 1280×800\)\./);
    assert.ok(sent[0].includes(`Bản thiết kế: ${design}`));
    assert.match(sent[0], /http:\/\/localhost:5173\/urls .*ảnh chụp hiện tại: \.claude\/annotations\/\d{4}-\d\d-\d\d\/cmp-\d+\.png/);
    assert.match(sent[0], /không chép HTML \/ CSS của bản thiết kế/);
    await assert.rejects(ann.askCompare(root, { session: 'pty-1', before: 'javascript:alert(1)', page: 'localhost:5173', route: '/' }), /bản Trước không hợp lệ/);
    await assert.rejects(ann.askCompare(root, { session: 'pty-1', before: design, page: 'evil.com', route: '/' }), /bản đang làm/);
    await assert.rejects(ann.askCompare(root, { before: design, page: 'localhost:5173', route: '/' }), /Chưa có phiên Claude/);
  });

  test('AGT-13 Kiểm tra UI có chỗ đánh dấu: gửi đúng các chỗ đó theo số # kèm bản nhánh gốc, thành Đang sửa', async () => {
    const root = makeRepo();
    await ann.saveAnnotation(root, '/urls', area({ text: 'Nút lệch so với bản trước' }), null);
    const sent: string[] = [];
    ann.annotationIO.ask = async (_s, text) => {
      sent.push(text);
      return 'sent';
    };
    const r = await ann.askCompare(root, { session: 'pty-2', target: 'Phiên chính', before: 'http://localhost:5174/urls', page: 'localhost:5173/urls', route: '/urls', viewport: { w: 1280, h: 800 } });
    assert.equal(r.sent, 1);
    assert.equal(r.list[0].st, 's');
    assert.match(sent[0], /^Sửa 1 chỗ khác giữa bản đang làm và bản trước \(nhánh gốc\) trên \/urls/);
    assert.match(sent[0], /Bản trước \(nhánh gốc\): http:\/\/localhost:5174\/urls/);
    assert.match(sent[0], /#1 Vùng x=812 y=210 230×280px\n[\s\S]*Góp ý: Nút lệch so với bản trước/);
    assert.match(sent[0], /Chỉ sửa các chỗ đã đánh dấu/);
    assert.doesNotMatch(sent[0], /Phần sau dấu #/);
  });

  test('AGT-13 Kiểm tra UI gửi kèm chỗ khác người dùng khoanh trên hai bản (K1, K2…), bỏ dòng không đúng dạng', async () => {
    const root = makeRepo();
    const sent: string[] = [];
    ann.annotationIO.ask = async (_s, text) => {
      sent.push(text);
      return 'sent';
    };
    const diffs = ['K1 "nút Tạo URL nằm dưới ô lọc" · Trước x=20 y=60 120×40 · Đang làm x=900 y=60 120×40', 'K2 "thiếu nút Xuất Excel" · Trước x=900 y=60 100×32 · Đang làm —', 'rm -rf /'];
    await ann.askCompare(root, { session: 'pty-3', before: 'https://x.io/d.html', page: 'localhost:5173/urls', route: '/urls', diffs });
    assert.match(sent[0], /Chỗ khác người dùng đã khoanh trên hai bản[^\n]*\nK1 "nút Tạo URL nằm dưới ô lọc" · Trước x=20 y=60 120×40 · Đang làm x=900 y=60 120×40\nK2 /);
    assert.doesNotMatch(sent[0], /rm -rf/);
    assert.match(sent[0], /Trả lời theo từng số K/);
  });
});
