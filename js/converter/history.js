/**
 * Labeled Bounded Timeline History Stack for converter settings and SubjectMask snapshots.
 * Supports linear Ctrl+Z / Ctrl+Shift+Z and direct jump-to-step from the History panel.
 */

export class HistoryStack {
  constructor(limit = 40) {
    this.limit = Math.max(2, limit);
    this.entries = [];
    this.index = -1;
    this._nextId = 1;
  }

  reset(entry, label = 'Initial') {
    this.entries = [{ ...entry, id: this._nextId++, label }];
    this.index = 0;
  }

  push(entry, label = 'Edit') {
    if (this.index < this.entries.length - 1) {
      this.entries = this.entries.slice(0, this.index + 1);
    }
    this.entries.push({ ...entry, id: this._nextId++, label });
    if (this.entries.length > this.limit) {
      this.entries.shift();
    }
    this.index = this.entries.length - 1;
  }

  undo() {
    if (this.index <= 0) return null;
    this.index--;
    return this.entries[this.index];
  }

  redo() {
    if (this.index < 0 || this.index >= this.entries.length - 1) return null;
    this.index++;
    return this.entries[this.index];
  }

  jumpTo(targetIndex) {
    if (this.entries.length === 0) return null;
    const clamped = Math.max(0, Math.min(this.entries.length - 1, targetIndex));
    if (clamped === this.index) return null;
    this.index = clamped;
    return this.entries[this.index];
  }

  get present() {
    return this.index >= 0 ? this.entries[this.index] : null;
  }

  get canUndo() {
    return this.index > 0;
  }

  get canRedo() {
    return this.index >= 0 && this.index < this.entries.length - 1;
  }

  get length() {
    return this.entries.length;
  }

  list() {
    return this.entries.map((e, i) => ({
      index: i,
      id: e.id,
      label: e.label,
      isCurrent: i === this.index,
      isFuture: i > this.index,
    }));
  }
}
