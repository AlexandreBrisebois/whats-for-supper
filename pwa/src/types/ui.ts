export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export type ToastType = 'success' | 'error' | 'info' | 'warning' | 'loading';

export interface Toast {
  id: string;
  type: ToastType;
  message: string;
  persistent?: boolean;
}
