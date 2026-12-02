import { cn } from "@/lib/utils";

export interface PainefyLogoProps {
  size?: "sm" | "md" | "lg";
  className?: string;
}

const CONTAINER_SIZES = {
  sm: "h-8 w-8 rounded-xl",
  md: "h-10 w-10 rounded-2xl",
  lg: "h-11 w-11 rounded-2xl",
};

const ICON_SIZES = {
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-6 w-6",
};

/**
 * Símbolo geométrico do Painefy (sem texto):
 * duas comunidades conectadas convergindo em um único painel.
 */
export function PainefyLogo({ size = "md", className }: PainefyLogoProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center bg-accent text-text-on-dark shadow-xs",
        CONTAINER_SIZES[size],
        className
      )}
    >
      <svg
        viewBox="0 0 32 32"
        fill="none"
        className={ICON_SIZES[size]}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect x="4" y="5" width="10.5" height="9.5" rx="3.2" fill="currentColor" />
        <rect
          x="17.5"
          y="5"
          width="10.5"
          height="9.5"
          rx="3.2"
          fill="currentColor"
          fillOpacity="0.65"
        />
        <rect x="4" y="17.5" width="24" height="9.5" rx="4.2" fill="currentColor" />
      </svg>
    </div>
  );
}
