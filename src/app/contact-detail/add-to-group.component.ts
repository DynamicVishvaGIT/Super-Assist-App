import { Component, ElementRef, EventEmitter, Input, NgZone, OnDestroy, OnInit, Output, ViewChild } from '@angular/core';
import { Subject, takeUntil } from 'rxjs';

import { Api } from '../api';
import { Common } from '../common';

export interface ContactGroup {
  id: number;
  title: string;
  total_contacts: number;
  is_member: boolean;
}

// same icon/colour rotation as the web popup (picked by group id)
const LOOKS = [
  { icon: 'ribbon-outline', bg: '#d8f0ec', fg: '#006a61' },
  { icon: 'cart-outline', bg: '#e4e0ff', fg: '#3a22c9' },
  { icon: 'laptop-outline', bg: '#ffe5c7', fg: '#1c2352' },
  { icon: 'people-outline', bg: '#e4e0ff', fg: '#3a22c9' },
  { icon: 'gift-outline', bg: '#d5f8dc', fg: '#107a2c' }
];

@Component({
  selector: 'app-add-to-group',
  templateUrl: './add-to-group.component.html',
  styleUrls: ['./add-to-group.component.scss'],
  standalone: false,
})
export class AddToGroupComponent implements OnInit, OnDestroy {

  @Input() convId!: string | number;
  @Input() name = '';
  @Output() closed = new EventEmitter<void>();
  @Output() saved = new EventEmitter<void>();

  @ViewChild('newName') newName?: ElementRef<HTMLInputElement>;
  @ViewChild('list') list?: ElementRef<HTMLElement>;

  groups: ContactGroup[] = [];
  selected = new Set<number>();
  search = '';
  newGroupName = '';
  showNew = false;
  loading = true;
  loadError = '';
  creating = false;
  saving = false;
  closing = false;
  keyboardGap = 0;

  private destroy$ = new Subject<void>();

  // keeps the sheet above the on-screen keyboard (iOS overlays it, Android may resize)
  private onViewport = () => this.zone.run(() => {
    const vv = window.visualViewport;
    this.keyboardGap = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  });

  constructor(private api: Api, private common: Common, private zone: NgZone) {}

  ngOnInit(): void {
    window.visualViewport?.addEventListener('resize', this.onViewport);
    window.visualViewport?.addEventListener('scroll', this.onViewport);
    this.load();
  }

  ngOnDestroy(): void {
    window.visualViewport?.removeEventListener('resize', this.onViewport);
    window.visualViewport?.removeEventListener('scroll', this.onViewport);
    this.destroy$.next();
    this.destroy$.complete();
  }

  load(): void {
    this.loading = true;
    this.loadError = '';
    this.api.contact_groups(this.convId)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res: any) => {
          this.groups = Array.isArray(res?.data) ? res.data : [];
          this.loading = false;
        },
        error: (message: any) => {
          this.loadError = String(message || 'Something went wrong');
          this.loading = false;
        }
      });
  }

  get visible(): ContactGroup[] {
    const term = this.search.trim().toLowerCase();
    return term ? this.groups.filter(g => String(g.title).toLowerCase().includes(term)) : this.groups;
  }

  get selectable(): ContactGroup[] {
    return this.visible.filter(g => !g.is_member);
  }

  get allSelected(): boolean {
    const open = this.selectable;
    return open.length > 0 && open.every(g => this.selected.has(g.id));
  }

  look(group: ContactGroup) {
    return LOOKS[Math.abs(Number(group.id) || 0) % LOOKS.length];
  }

  countText(group: ContactGroup): string {
    const count = Number(group.total_contacts || 0);
    return count.toLocaleString('en-IN') + ' contact' + (count === 1 ? '' : 's') + (group.is_member ? ' · Already added' : '');
  }

  trackById(_: number, group: ContactGroup) {
    return group.id;
  }

  toggle(group: ContactGroup): void {
    if (group.is_member || this.saving) {
      return;
    }
    this.selected.has(group.id) ? this.selected.delete(group.id) : this.selected.add(group.id);
  }

  toggleAll(): void {
    const select = !this.allSelected;
    this.selectable.forEach(g => select ? this.selected.add(g.id) : this.selected.delete(g.id));
  }

  toggleNew(show = !this.showNew): void {
    this.showNew = show;
    this.newGroupName = '';
    if (show) {
      setTimeout(() => this.newName?.nativeElement.focus(), 220);
    } else {
      this.newName?.nativeElement.blur();
    }
  }

  create(): void {
    const title = this.newGroupName.trim();
    if (this.creating) {
      return;
    }
    if (!title) {
      this.toast('Enter a group name', 'toast-error');
      return;
    }
    this.creating = true;
    this.api.create_empty_group(title)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res: any) => {
          this.creating = false;
          if (!res?.data?.id) {
            this.toast(res?.message || 'Something went wrong', 'toast-error');
            return;
          }
          // newest group first, already ticked
          this.groups = [{ total_contacts: 0, is_member: false, ...res.data }, ...this.groups];
          this.selected.add(res.data.id);
          this.search = '';
          this.toggleNew(false);
          this.list?.nativeElement.scrollTo({ top: 0, behavior: 'smooth' });
        },
        error: (message: any) => {
          this.creating = false;
          this.toast(String(message || 'Something went wrong'), 'toast-error');
        }
      });
  }

  save(): void {
    if (!this.selected.size || this.saving) {
      return;
    }
    const ids = Array.from(this.selected);
    this.saving = true;
    this.api.add_contact_to_groups(this.convId, ids)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res: any) => {
          this.saving = false;
          if (res?.status === false) {
            this.toast(res?.message || 'Something went wrong', 'toast-error');
            return;
          }
          this.toast(this.name + ' added to ' + ids.length + ' group' + (ids.length === 1 ? '' : 's'), 'toast-success');
          this.saved.emit();
          this.close();
        },
        error: (message: any) => {
          this.saving = false;
          this.toast(String(message || 'Something went wrong'), 'toast-error');
        }
      });
  }

  close(): void {
    if (this.closing) {
      return;
    }
    this.closing = true;
    (document.activeElement as HTMLElement | null)?.blur();
    setTimeout(() => this.closed.emit(), 220);
  }

  private toast(message: string, type: string): void {
    this.common.showToastMessage(message, type, '', 2000);
  }
}
