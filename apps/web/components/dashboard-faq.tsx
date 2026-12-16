'use client';

import { useMessages } from 'next-intl';

import { FaqGroupAccordion } from '@/components/faq-group-accordion';

export function DashboardFaq({
  groupId,
  testId,
}: {
  groupId: string;
  testId?: string;
}) {
  const messages = useMessages();
  const group = messages.landing?.faq?.groups?.find(
    (item) => item.id === groupId,
  );

  if (!group) {
    return null;
  }

  return (
    <section
      className="mx-auto w-full max-w-2xl px-4 pb-8"
      data-testid={testId}
    >
      <h2 className="text-foreground mb-4 text-center text-lg font-semibold">
        {group.category}
      </h2>
      <FaqGroupAccordion
        className="border-border w-full rounded-md border"
        defaultOpen
        itemClassName="border-border px-5"
        questions={group.questions}
      />
    </section>
  );
}
