"use client";

export interface TypingAnimationProps {
  text: string;
  active?: boolean;
  placeholder?: string;
}

export function TypingAnimation({
  text,
  active = false,
  placeholder = "",
}: TypingAnimationProps) {
  if (!text) {
    return <span className="opacity-55">{placeholder}</span>;
  }

  return (
    <span className="inline-flex items-center">
      <span>{text}</span>
      {active && (
        <span
          aria-hidden="true"
          className="ml-0.5 inline-block h-3.5 w-[1.5px] bg-current animate-pulse"
        />
      )}
    </span>
  );
}
