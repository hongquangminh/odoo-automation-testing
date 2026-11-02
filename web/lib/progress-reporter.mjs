// Reporter của Playwright: ghi tiến độ thật của lần chạy (đã xong k/N kịch bản, kịch bản và bước đang chạy) ra file QC_PROGRESS_FILE để web hiện cho QC.
// Chỉ ghi file, không đổi kết quả chạy; lỗi ghi file bị bỏ qua để không làm hỏng lần chạy.
import { renameSync, writeFileSync } from 'node:fs';

const isSetup = (test) => test.parent.project()?.name === 'setup'; // bước đăng nhập chung, không tính là kịch bản của QC

export default class Progress {
  s = { total: 0, done: 0, failed: 0, current: null, step: null };

  write() {
    const f = process.env.QC_PROGRESS_FILE;
    if (!f) return;
    try { writeFileSync(f + '.tmp', JSON.stringify(this.s)); renameSync(f + '.tmp', f); } catch {}
  }

  printsToStdio() { return false; }

  onBegin(config, suite) {
    this.s.total = suite.allTests().filter((t) => !isSetup(t)).length;
    this.write();
  }

  onTestBegin(test) {
    if (isSetup(test)) return;
    this.s.current = test.title; this.s.step = null;
    this.write();
  }

  onStepBegin(test, result, step) {
    if (isSetup(test) || step.category !== 'test.step') return;
    this.s.step = step.title;
    this.write();
  }

  onTestEnd(test, result) {
    if (isSetup(test)) return;
    const last = result.status === 'passed' || result.status === 'skipped' || result.retry >= test.retries; // lần chạy lại chưa tính là xong
    if (!last) return;
    this.s.done++;
    if (result.status !== 'passed' && result.status !== 'skipped') this.s.failed++;
    this.s.current = null; this.s.step = null;
    this.write();
  }
}
