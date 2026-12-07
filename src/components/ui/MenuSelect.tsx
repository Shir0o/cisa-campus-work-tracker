import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface MenuSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface MenuSelectProps {
  value: string;
  options: MenuSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
  leading?: React.ReactNode;
  prefix?: string;
  disabled?: boolean;
  'data-testid'?: string;
}

type Position = {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
};

/**
 * A listbox-style select for filters and other compact controls.
 *
 * Native `<select>` menus are drawn by the OS and cannot follow the app's
 * surfaces. This keeps the trigger in the app's own field style and renders
 * the option list in a portal, so it is not clipped by a scrolling filter
 * panel. It supports mouse, Escape, arrow keys, Home/End and Enter.
 */
export default function MenuSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = '',
  className,
  buttonClassName,
  menuClassName,
  leading,
  prefix,
  disabled = false,
  'data-testid': testId,
}: MenuSelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<Position | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;

  const close = (focus = false) => {
    setOpen(false);
    setPosition(null);
    if (focus) buttonRef.current?.focus();
  };

  const openMenu = () => {
    const initial = options.findIndex((option) => option.value === value);
    setActive(initial >= 0 ? initial : 0);
    setOpen(true);
  };

  const updatePosition = () => {
    const trigger = buttonRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(Math.max(rect.width, 180), viewportWidth - 16);
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, viewportWidth - width - 8),
    );
    const spaceBelow = viewportHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const above = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(0, Math.min(320, above ? spaceAbove : spaceBelow));
    setPosition(
      above
        ? {
            left,
            width,
            maxHeight,
            bottom: viewportHeight - rect.top + 6,
          }
        : {
            left,
            width,
            maxHeight,
            top: rect.bottom + 6,
          },
    );
  };

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open]);

  useEffect(() => {
    if (open && position) menuRef.current?.focus();
  }, [open, position]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        buttonRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      close();
    };
    const onResize = () => updatePosition();
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, options, value]);

  const choose = (option: MenuSelectOption) => {
    if (option.disabled) return;
    onChange(option.value);
    close(true);
  };

  const move = (delta: number) => {
    if (options.length === 0) return;
    let next = active;
    for (let i = 0; i < options.length; i++) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) {
        setActive(next);
        return;
      }
    }
  };

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActive(options.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const option = options[active];
      if (option) choose(option);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close();
    }
  };

  return (
    <div className={cn('relative inline-flex min-w-0', className)}>
      <button
        ref={buttonRef}
        type="button"
        data-testid={testId}
        disabled={disabled}
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => {
          if (disabled) return;
          if (open) close();
          else openMenu();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (open) move(event.key === 'ArrowDown' ? 1 : -1);
            else openMenu();
          } else if (event.key === 'Enter' && open) {
            event.preventDefault();
            const option = options[active];
            if (option) choose(option);
          } else if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
        className={cn(
          'h-11 w-full min-w-0 inline-flex items-center justify-between gap-2 rounded-xl',
          'border border-outline-variant bg-surface px-3 text-sm text-on-surface',
          'outline-none transition-colors focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary',
          'disabled:cursor-not-allowed disabled:opacity-50',
          buttonClassName,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {leading}
          {prefix && (
            <span className="shrink-0 text-on-surface-variant">{prefix}</span>
          )}
          <span className="truncate">{selected?.label ?? placeholder}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'w-4 h-4 shrink-0 text-on-surface-variant transition-transform',
            open && 'rotate-180',
          )}
        />
      </button>

      {open &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
            aria-activedescendant={`${listId}-${active}`}
            tabIndex={-1}
            onKeyDown={onMenuKeyDown}
            style={{
              position: 'fixed',
              left: position.left,
              width: position.width,
              maxHeight: position.maxHeight,
              top: position.top,
              bottom: position.bottom,
            }}
            className={cn(
              'z-[130] overflow-y-auto rounded-xl border border-outline-variant',
              'bg-surface-container-high py-1.5 shadow-2xl outline-none',
              menuClassName,
            )}
          >
            {options.map((option, index) => (
              <button
                key={option.value}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                aria-selected={index === selectedIndex}
                aria-disabled={option.disabled || undefined}
                disabled={option.disabled}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(option)}
                className={cn(
                  'flex w-full min-h-10 items-center gap-2 px-3 py-2 text-left text-sm',
                  'transition-colors hover:bg-surface-variant disabled:cursor-not-allowed disabled:opacity-40',
                  index === active && 'bg-surface-variant',
                  index === selectedIndex && 'font-semibold text-accent',
                )}
              >
                <span className="flex-1 truncate">{option.label}</span>
                {index === selectedIndex && (
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
