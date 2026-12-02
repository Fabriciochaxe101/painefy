"use client";

import {
  forwardRef,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      helperText,
      error,
      leftIcon,
      rightIcon,
      className,
      id,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;

    return (
      <div className="flex w-full flex-col gap-2">
        {label && (
          <label
            htmlFor={inputId}
            className="text-sm font-medium text-text-primary"
          >
            {label}
          </label>
        )}

        <div className="relative flex items-center">
          {leftIcon && (
            <span className="pointer-events-none absolute left-4 text-text-secondary">
              {leftIcon}
            </span>
          )}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={Boolean(error)}
            className={cn(
              "h-[52px] w-full rounded-2xl border bg-surface px-4 text-base text-text-primary placeholder:text-text-secondary/70 transition-shadow",
              "focus:outline-none focus:bg-primary focus:border-accent focus:ring-2 focus:ring-accent/30",
              "disabled:opacity-50 disabled:cursor-not-allowed",
              error
                ? "border-error focus:border-error focus:ring-error/30"
                : "border-border-default",
              Boolean(leftIcon) && "pl-11",
              Boolean(rightIcon) && "pr-11",
              className
            )}
            {...props}
          />
          {rightIcon && (
            <span className="absolute right-4 text-text-secondary">
              {rightIcon}
            </span>
          )}
        </div>

        {error ? (
          <p className="text-sm text-error">{error}</p>
        ) : (
          helperText && <p className="text-sm text-text-secondary">{helperText}</p>
        )}
      </div>
    );
  }
);

Input.displayName = "Input";

export interface TextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, helperText, error, className, id, ...props }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;

    return (
      <div className="flex w-full flex-col gap-2">
        {label && (
          <label
            htmlFor={inputId}
            className="text-sm font-medium text-text-primary"
          >
            {label}
          </label>
        )}

        <textarea
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          className={cn(
            "min-h-[112px] w-full rounded-2xl border bg-surface p-4 text-base text-text-primary placeholder:text-text-secondary/70 transition-shadow",
            "focus:outline-none focus:bg-primary focus:border-accent focus:ring-2 focus:ring-accent/30",
            "disabled:opacity-50 disabled:cursor-not-allowed",
            error
              ? "border-error focus:border-error focus:ring-error/30"
              : "border-border-default",
            className
          )}
          {...props}
        />

        {error ? (
          <p className="text-sm text-error">{error}</p>
        ) : (
          helperText && <p className="text-sm text-text-secondary">{helperText}</p>
        )}
      </div>
    );
  }
);

Textarea.displayName = "Textarea";
