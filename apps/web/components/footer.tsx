import Link from 'next/link';
import { getMessages } from 'next-intl/server';

import type { Locale } from '@/lib/i18n/i18n-config';
import { Link as LocaleLink } from '@/lib/i18n/navigation';

async function Footer({ lang }: { lang: Locale }) {
  const dict = ((await getMessages({ locale: lang })) as IntlMessages).footer;
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t border-white/5 bg-black">
      <div className="container mx-auto px-6 py-10 md:py-16">
        {/* Top: Brand + Link columns */}
        <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:grid-cols-6 lg:gap-12">
          {/* Brand column */}
          <div className="col-span-2 sm:col-span-3 lg:col-span-2">
            <Link
              className="text-foreground inline-block text-lg font-bold tracking-tight"
              href={`/${lang}`}
            >
              SexyVoice.ai
            </Link>
            <p className="text-muted-foreground mt-2 max-w-xs text-sm leading-relaxed">
              {dict.tagline}
            </p>
            {/* Social icons */}
            <div className="mt-5 flex items-center gap-3">
              <Link
                aria-label="Twitter/X"
                className="hit-area-2 text-muted-foreground hover:text-foreground flex h-9 w-9 items-center justify-center rounded-lg bg-white/5 transition-colors hover:bg-white/10"
                href="https://x.com/sexyvoiceai"
                rel="noopener noreferrer"
                target="_blank"
              >
                <span className="iconify logos--x" />
              </Link>
              <Link
                aria-label="Instagram"
                className="hit-area-2 text-muted-foreground hover:text-foreground flex h-9 w-9 items-center justify-center rounded-lg bg-white/5 transition-colors hover:bg-white/10"
                href="https://instagram.com/sexyvoice_ai"
                rel="noopener noreferrer"
                target="_blank"
              >
                <span className="iconify logos--instagram-icon" />
              </Link>
            </div>
          </div>

          {/* Features column */}
          <div>
            <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
              {dict.featuresHeading}
            </h3>
            <ul className="space-y-2.5">
              <li>
                <Link
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href={`/${lang}/voice-call`}
                >
                  {dict.voiceCalling}
                </Link>
              </li>
              <li>
                <Link
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href={`/${lang}/voice-cloning`}
                >
                  {dict.voiceCloning}
                </Link>
              </li>
            </ul>
          </div>

          {/* Tools column */}
          <div>
            <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
              {dict.toolsHeading}
            </h3>
            <ul className="space-y-2.5">
              <li>
                <Link
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href={`/${lang}/tools/audio-converter`}
                >
                  {dict.audioConverter}
                </Link>
              </li>
              <li>
                <Link
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href={`/${lang}/tools/transcribe`}
                >
                  {dict.transcribe}
                </Link>
              </li>
              <li>
                <Link
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href={`/${lang}/tools/audio-joiner`}
                >
                  {dict.audioJoiner}
                </Link>
              </li>
            </ul>
          </div>

          {/* Company column */}
          <div>
            <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
              {dict.companyHeading}
            </h3>
            <ul className="space-y-2.5">
              <li>
                <a
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href="https://docs.sexyvoice.ai"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {dict.docs}
                </a>
              </li>
              <li>
                <a
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href="https://status.sexyvoice.ai"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {dict.statusPage}
                </a>
              </li>
            </ul>
          </div>

          {/* Legal column */}
          <div>
            <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
              {dict.legalHeading}
            </h3>
            <ul className="space-y-2.5">
              <li>
                <Link
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href={`/${lang}/privacy-policy`}
                >
                  {dict.privacyPolicy}
                </Link>
              </li>
              <li>
                <Link
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href={`/${lang}/terms`}
                >
                  {dict.termsAndConditions}
                </Link>
              </li>
              <li>
                <LocaleLink
                  className="hit-area-y-1 hover:text-foreground text-sm text-gray-400 transition-colors"
                  href="/report-abuse"
                  locale={lang}
                >
                  {dict.reportAbuse}
                </LocaleLink>
              </li>
            </ul>
          </div>
        </div>

        {/* Divider + Copyright */}
        <div className="mt-10 border-t border-white/5 pt-6 md:mt-14">
          <p className="text-center text-xs text-gray-500">
            &copy; {currentYear} {dict.copyright}
          </p>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
