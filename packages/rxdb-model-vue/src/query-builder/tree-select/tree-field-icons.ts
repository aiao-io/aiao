import {
  Braces as BracesIcon,
  Calendar as CalendarIcon,
  Hash as HashIcon,
  Link2 as Link2Icon,
  ListChecks as ListChecksIcon,
  List as ListIcon,
  Table as TableIcon,
  ToggleLeft as ToggleLeftIcon,
  Type as TypeIcon
} from '@lucide/vue';
import type { Component } from 'vue';

export const typeIconMap: Partial<Record<string, Component>> = {
  string: TypeIcon,
  number: HashIcon,
  boolean: ToggleLeftIcon,
  date: CalendarIcon,
  array: ListIcon,
  object: BracesIcon,
  relation: Link2Icon,
  enum: ListChecksIcon,
  keyValue: TableIcon
};
export const typeColorMap: Partial<Record<string, string>> = {
  string: 'text-success',
  number: 'text-warning',
  boolean: 'text-info',
  date: 'text-secondary',
  array: 'text-accent',
  object: 'text-base-content/60',
  relation: 'text-primary',
  enum: 'text-warning',
  keyValue: 'text-accent'
};
export const defaultTypeIcon = TypeIcon;
export const defaultTypeColor = 'text-base-content/40';
