'use client';

import {
  BarChart3,
  CreditCard,
  ExternalLink,
  FileAudio,
  FileClock,
  FileText,
  KeyRound,
  Mic2,
  PhoneIcon,
  ReceiptText,
  Scissors,
  Wand2,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type MouseEvent, useEffect, useState } from 'react';

import logoSmall from '@/app/assets/s-logo-small.svg';
import { Banner } from '@/components/banner';
import { ChangelogMenu, ChangelogSheet } from '@/components/changelog-menu';
import CreditsSection from '@/components/credits-section';
import { DashboardAnalytics } from '@/components/dashboard-analytics';
import { NavigationPending } from '@/components/navigation-pending';
import { SidebarFooterMenu } from '@/components/sidebar-footer-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import type { ResolvedBanner } from '@/lib/banners/types';
import type { Locale } from '@/lib/i18n/i18n-config';

interface DashboardUIProps {
  activeBanners: ResolvedBanner[];
  children: React.ReactNode;
  creditTransactions: Pick<Tables<'credit_transactions'>, 'amount'>[];
  isPaidUser: boolean;
  lang: Locale;
  userId: string;
}

export default function DashboardUI({
  activeBanners,
  children,
  creditTransactions,
  isPaidUser,
  userId,
  lang,
}: DashboardUIProps) {
  const pathname = usePathname();
  const t = useTranslations('pages');
  const tSidebar = useTranslations('sidebar');
  // The page a sidebar click navigates away from. A click on the current page
  // clears it: Next.js still navigates, which cancels any pending one.
  const [navigationFrom, setNavigationFrom] = useState<string | null>(null);
  // Reset only after a pathname change commits, including browser back and
  // forward. A reset during render would also run in the pending navigation's
  // unfinished render, and React would then skip the next clear as a no-op.
  useEffect(() => {
    setNavigationFrom((from) => (from === pathname ? from : null));
  }, [pathname]);
  const isNavigating = navigationFrom === pathname;

  const handleNavigationClick = (event: MouseEvent, href: string) => {
    const opensElsewhere =
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (!opensElsewhere) {
      setNavigationFrom(href === pathname ? null : pathname);
    }
  };

  const navigation = [
    {
      current: pathname === `/${lang}/dashboard/generate`,
      href: `/${lang}/dashboard/generate`,
      icon: Wand2,
      name: t('/dashboard/generate'),
    },
    {
      current: pathname === `/${lang}/dashboard/clone`,
      href: `/${lang}/dashboard/clone`,
      icon: Mic2,
      name: t('/dashboard/clone'),
    },
    {
      current: pathname === `/${lang}/dashboard/call`,
      href: `/${lang}/dashboard/call`,
      icon: PhoneIcon,
      name: t('/dashboard/call'),
    },
    {
      current: pathname === `/${lang}/dashboard/credits`,
      href: `/${lang}/dashboard/credits`,
      icon: CreditCard,
      name: t('/dashboard/credits'),
    },
    {
      current: pathname === `/${lang}/dashboard/history`,
      href: `/${lang}/dashboard/history`,
      icon: FileClock,
      name: t('/dashboard/history'),
    },
    {
      current: pathname === `/${lang}/dashboard/usage`,
      href: `/${lang}/dashboard/usage`,
      icon: BarChart3,
      name: t('/dashboard/usage'),
    },
    {
      current: pathname === `/${lang}/dashboard/api-keys`,
      href: `/${lang}/dashboard/api-keys`,
      icon: KeyRound,
      name: t('/dashboard/api-keys'),
    },
    ...(isPaidUser
      ? [
          {
            current: pathname === `/${lang}/dashboard/api-billing`,
            href: `/${lang}/dashboard/api-billing`,
            icon: ReceiptText,
            name: t('/dashboard/api-billing'),
          },
        ]
      : []),
  ];

  const freeTools = [
    {
      href: `/${lang}/tools/audio-converter`,
      icon: FileAudio,
      name: t('/tools/audio-converter'),
    },
    {
      href: `/${lang}/tools/transcribe`,
      icon: FileText,
      name: t('/tools/transcribe'),
    },
    {
      href: `/${lang}/tools/audio-joiner`,
      icon: Scissors,
      name: t('/tools/audio-joiner'),
    },
  ];

  return (
    <div className="bg-background max-lg:has-data-inworld-call-frame:bg-inworld-call min-h-screen max-lg:has-data-inworld-call-frame:min-h-dvh">
      {/* Keep the sheet mounted when the mobile sidebar closes. */}
      <ChangelogSheet>
        <SidebarProvider defaultOpen>
          <DashboardAnalytics lang={lang} userId={userId} />
          <NavigationPending pending={isNavigating} />
          <Sidebar collapsible="icon">
            <SidebarHeader className="flex-row">
              <SidebarTrigger
                className="bg-accent border-border ml-2 hidden size-11 shrink-0 rounded-full border in-data-[mobile=true]:in-[body:has([data-inworld-call-header])]:inline-flex [&_svg]:size-5"
                type="button"
              />
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    aria-label="SexyVoice.ai"
                    className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground items-end group-data-[state=expanded]:gap-0"
                    data-visual-test="transparent"
                    size="lg"
                  >
                    <div className="aspect-square group-data-[collapsible=icon]:size-9">
                      <Image
                        alt=""
                        height={292 / 8}
                        src={logoSmall}
                        width={221 / 8}
                      />
                    </div>
                    <span className="text-xl font-semibold">exyVoice.ai</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarHeader>

            <SidebarContent>
              <SidebarGroup>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {navigation.map((item) => (
                      <SidebarMenuItem key={item.name}>
                        <SidebarMenuButton asChild isActive={item.current}>
                          <Link
                            href={item.href}
                            onClick={(event) =>
                              handleNavigationClick(event, item.href)
                            }
                          >
                            <item.icon className="mr-3 size-5" />
                            <span>{item.name}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
              <SidebarGroup>
                <SidebarGroupLabel>{tSidebar('freeTools')}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {freeTools.map((item) => (
                      <SidebarMenuItem key={item.name}>
                        <SidebarMenuButton asChild>
                          <Link href={item.href} target="_blank">
                            <item.icon className="mr-3 size-5" />
                            <span>{item.name}</span>
                            <ExternalLink className="max-h-3 max-w-3" />
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </SidebarContent>

            <SidebarFooter>
              <CreditsSection
                creditTransactions={creditTransactions}
                showMinutes={pathname === `/${lang}/dashboard/call`}
                userId={userId}
              />
              <SidebarFooterMenu lang={lang} />
              <ChangelogMenu />
            </SidebarFooter>
          </Sidebar>

          <div className="group/dashboard relative flex min-w-0 flex-1 flex-col">
            <div
              className="bg-background max-lg:group-[:has([data-inworld-call-frame]):not(:has([data-dashboard-banner]))]/dashboard:bg-inworld-call sticky top-0 z-30 flex h-12 items-center border-b px-4 shadow-sm group-has-data-dashboard-banner/dashboard:absolute group-has-data-inworld-call-header/dashboard:hidden group-has-[[data-dashboard-banner]]/dashboard:left-0 group-has-[[data-dashboard-banner]]/dashboard:size-11 group-has-[[data-dashboard-banner]]/dashboard:border-0 group-has-[[data-dashboard-banner]]/dashboard:bg-transparent group-has-[[data-dashboard-banner]]/dashboard:px-0 group-has-[[data-dashboard-banner]]/dashboard:shadow-none sm:px-6 lg:hidden"
              id="dashboard-mobile-header"
            >
              <SidebarTrigger className="size-11 lg:hidden" />
            </div>

            <Banner banners={activeBanners} inDashboard />

            <main
              className="flex-1 px-4 py-8 max-lg:has-data-inworld-call-frame:p-0 sm:px-6 lg:px-8"
              id="main-content"
            >
              {children}
            </main>
            <footer className="border-t p-4 text-center max-lg:group-has-data-inworld-call-frame/dashboard:hidden">
              <p className="text-xs text-gray-500">
                <a
                  className="hover:underline"
                  href="https://status.sexyvoice.ai"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Status Page
                </a>
                <span> - </span>
                <a
                  className="hover:underline"
                  href="https://sexyvoice.featurebase.app/"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Roadmap
                </a>
              </p>
            </footer>
          </div>
        </SidebarProvider>
      </ChangelogSheet>
    </div>
  );
}
