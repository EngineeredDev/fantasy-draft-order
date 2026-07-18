// The persistent draft-order board: picks 1–14, filling from the bottom up as
// managers fall. Pick 14 goes to the first manager out; pick 1 to the winner.
export class BigBoard {
  private rows: HTMLElement[] = [];

  build(count: number) {
    const root = document.getElementById('bigboard')!;
    root.innerHTML = '<div class="bb-title">THE BIG BOARD</div>';
    this.rows = [];
    for (let i = 1; i <= count; i++) {
      const row = document.createElement('div');
      row.className = 'bb-row empty';
      row.innerHTML = `<span class="pk">${String(i).padStart(2, '0')}</span><b>—</b>`;
      root.appendChild(row);
      this.rows.push(row);
    }
  }

  lock(pickNo: number, name: string, icon: string, color: number) {
    const row = this.rows[pickNo - 1];
    if (!row || row.dataset.filled) return;
    row.dataset.filled = '1';
    row.classList.remove('empty');
    row.classList.add('just');
    const hex = '#' + color.toString(16).padStart(6, '0');
    row.innerHTML =
      `<span class="pk">${String(pickNo).padStart(2, '0')}</span>` +
      `<b style="color:${hex}">${name}</b><span class="ic">${icon}</span>`;
    setTimeout(() => row.classList.remove('just'), 1400);
  }
}
