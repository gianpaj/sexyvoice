'use client';

import {
  type ComponentPropsWithoutRef,
  forwardRef,
  type ReactNode,
} from 'react';

import { SpotlightField } from '@/components/spotlight-field';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

interface AnimatedPromptTextareaProps
  extends ComponentPropsWithoutRef<typeof Textarea> {
  children?: ReactNode;
}

export const AnimatedPromptTextarea = forwardRef<
  HTMLTextAreaElement,
  AnimatedPromptTextareaProps
>(({ children, className, onBlur, onFocus, ...props }, ref) => (
  <SpotlightField>
    <Textarea
      className={cn(
        'border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0',
        className,
      )}
      onBlur={onBlur}
      onFocus={onFocus}
      ref={ref}
      {...props}
    />
    {children}
  </SpotlightField>
));
AnimatedPromptTextarea.displayName = 'AnimatedPromptTextarea';
