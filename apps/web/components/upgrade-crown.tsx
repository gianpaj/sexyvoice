'use client';

import { Crown } from 'lucide-react';

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Link } from '@/lib/i18n/navigation';
import { trackUpgrade } from '@/lib/posthog-browser';
import { cn } from '@/lib/utils';

/**
 * Marks a paid-plan feature or limit. The tooltip explains it, and clicking
 * opens the credits page: touch screens never show the tooltip, so the link is
 * how phones reach the plans.
 */
export function UpgradeCrown({
  paid = false,
  tooltip,
}: {
  /** Already on a paid plan: the crown is muted. */
  paid?: boolean;
  tooltip: string;
}) {
  return (
    <TooltipProvider>
      <Tooltip
        delayDuration={100}
        onOpenChange={(open) => {
          if (open && !paid) trackUpgrade('crown', 'shown');
        }}
      >
        <TooltipTrigger asChild>
          <Link
            aria-label={tooltip}
            className="focus-visible:outline-ring inline-flex rounded-sm focus-visible:outline-2"
            href="/dashboard/credits"
            onClick={paid ? undefined : () => trackUpgrade('crown', 'clicked')}
          >
            <Crown
              aria-hidden="true"
              className={cn(
                'size-3.5',
                paid ? 'text-muted-foreground/50' : 'text-yellow-400',
              )}
            />
          </Link>
        </TooltipTrigger>
        <TooltipContent>
          <p>{tooltip}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
