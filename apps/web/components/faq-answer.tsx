import Link from 'next/link';

import { faqAnswerText } from '@/lib/faq';

export interface FaqLink {
  text: string;
  url: string;
}

export function FaqAnswer({
  answer,
  link,
}: {
  answer: string;
  link?: FaqLink;
}) {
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
