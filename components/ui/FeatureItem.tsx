import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface FeatureItemProps {
  icon: ReactNode;
  title: string;
  description: string;
  className?: string;
}

export function FeatureItem({
  icon,
  title,
  description,
  className,
}: FeatureItemProps) {
  return (
    <div className={cn("flex items-start gap-4", className)}>
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary text-text-primary">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-base font-medium text-text-primary">{title}</p>
        <p className="mt-0.5 text-sm leading-relaxed text-text-secondary">
          {description}
        </p>
      </div>
    </div>
  );
}
