import {
  ChevronRightIcon,
  Coins,
  Languages,
  type LucideIcon,
  PhoneCall,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { getMessages } from 'next-intl/server';

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { faqAnswerText } from '@/lib/faq';
import type { Locale } from '@/lib/i18n/i18n-config';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from './ui/accordion';

const faqIconMap: Record<string, LucideIcon> = {
  languages: Languages,
  liveCalling: PhoneCall,
  pricingAndAccess: Coins,
  trustAndPolicies: ShieldCheck,
  voiceCreation: Sparkles,
};

// Default group ids surfaced first, in this order. Pages reuse this component
// but each can lead with its own group via the `priorityGroupIds` prop; the
// general landing page keeps `liveCalling` first.
const DEFAULT_FAQ_GROUP_PRIORITY = ['liveCalling'];

// Any group not listed in `priority` keeps its original position from the
// message file (stable sort).
function sortFaqGroups<T extends { id: string }>(
  groups: readonly T[],
  priority: readonly string[],
): T[] {
  const priorityIndex = (id: string) => {
    const index = priority.indexOf(id);
    return index === -1 ? Number.POSITIVE_INFINITY : index;
  };
  return [...groups].sort((a, b) => priorityIndex(a.id) - priorityIndex(b.id));
}

interface FaqLink {
  text: string;
  url: string;
}

function renderAnswer(answer: string, link?: FaqLink) {
  const processed = faqAnswerText(answer);
  if (!link) return processed;
  const parts = processed.split('{link}');
  if (parts.length !== 2) return processed;
  return (
    <>
      {parts[0]}
      <Link
        className="text-primary underline underline-offset-4 hover:no-underline"
        href={link.url}
        rel="noopener noreferrer"
        target="_blank"
      >
        {link.text}
      </Link>
      {parts[1]}
    </>
  );
}

export const FAQComponent = async ({
  lang,
  priorityGroupIds = DEFAULT_FAQ_GROUP_PRIORITY,
}: {
  lang: Locale;
  /**
   * Group ids to surface first, in order; the first present group also opens by
   * default. Lets each page lead with its own group (e.g. the voice cloning
   * page passes `['voiceCloning']`). Defaults to `liveCalling`.
   */
  priorityGroupIds?: readonly string[];
}) => {
  const dict = ((await getMessages({ locale: lang })) as IntlMessages).landing
    .faq;
  const groups = sortFaqGroups(dict.groups, priorityGroupIds);
  return (
    <>
      <div className="mb-12 text-left">
        <h2 className="mb-2 text-3xl font-bold text-white">{dict.title}</h2>
        <p className="text-gray-200">{dict.subtitle}</p>
      </div>

      <Accordion
        className="w-full rounded-md border border-gray-500"
        collapsible
        defaultValue={groups[0] ? `item-${groups[0].id}` : undefined}
        type="single"
      >
        {groups.map((group) => {
          const Icon = faqIconMap[group.id] ?? Sparkles;

          return (
            <AccordionItem
              className="has-focus-visible:border-ring has-focus-visible:ring-ring/50 border-gray-500 outline-none first:rounded-t-md last:rounded-b-md has-focus-visible:z-10 has-focus-visible:ring-[3px]"
              key={group.id}
              value={`item-${group.id}`}
            >
              <AccordionTrigger
                className="px-5 [&[data-state=open]>svg]:rotate-90"
                data-slot="accordion-trigger"
              >
                <span className="flex items-center gap-4">
                  <Icon className="size-4 shrink-0" />
                  <span>{group.category}</span>
                </span>
              </AccordionTrigger>
              <AccordionContent className="pb-0">
                {group.questions.map((faq, i) => (
                  <Collapsible
                    className="bg-accent text-muted-foreground border-t border-gray-500 px-5"
                    defaultOpen={i === 0}
                    key={i}
                  >
                    <CollapsibleTrigger className="flex items-center gap-4 py-4 text-left text-white focus-visible:z-10 [&[data-state=open]>svg]:rotate-90">
                      <ChevronRightIcon className="size-4 shrink-0 transition-transform duration-200" />
                      {faq.question}
                    </CollapsibleTrigger>
                    <CollapsibleContent className="pb-4 text-sm whitespace-pre-wrap">
                      {renderAnswer(
                        faq.answer,
                        (faq as { link?: FaqLink }).link,
                      )}
                    </CollapsibleContent>
                  </Collapsible>
                ))}
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </>
  );
};
