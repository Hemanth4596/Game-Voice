import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leftIcon?: ReactNode;
  rightSlot?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, hint, error, leftIcon, rightSlot, id, className = '', ...props }, ref) => {
    const inputId = id ?? props.name;

    return (
      <div className="w-full space-y-1.5">
        {label ? (
          <label
            htmlFor={inputId}
            className="block text-xs font-medium uppercase tracking-wider text-slate-400"
          >
            {label}
          </label>
        ) : null}

        <div className="relative flex items-center">
          {leftIcon ? (
            <span className="pointer-events-none absolute left-3.5 text-slate-500">
              {leftIcon}
            </span>
          ) : null}

          <input
            ref={ref}
            id={inputId}
            className={[
              'h-11 w-full rounded-xl border bg-[#090e1d] text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:outline-none focus:ring-2',
              leftIcon ? 'pl-10' : 'pl-3.5',
              rightSlot ? 'pr-11' : 'pr-3.5',
              error
                ? 'border-rose-500/70 focus:border-rose-400 focus:ring-rose-500/25'
                : 'border-slate-700/70 focus:border-violet-500/80 focus:ring-violet-500/25',
              className,
            ]
              .filter(Boolean)
              .join(' ')}
            {...props}
          />

          {rightSlot ? <div className="absolute right-2 flex items-center">{rightSlot}</div> : null}
        </div>

        {error ? (
          <p role="alert" className="text-xs text-rose-400">
            {error}
          </p>
        ) : hint ? (
          <p className="text-xs text-slate-500">{hint}</p>
        ) : null}
      </div>
    );
  },
);

Input.displayName = 'Input';
