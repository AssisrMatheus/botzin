// spec: docs/specs/ui/classic-menu.md#control-layout
// The original 800 x 600 control slots use the same unit and palette as the match HUD.
import { cva } from '../lib/cva.ts';
import { baseVariants } from '../lib/variants.ts';

/** Classic screen geometry and states for the shell's localized and data-bound content. */
export const menuPart = cva({
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: {
    ...baseVariants,
    part: {
      backdrop: 'classic-backdrop pointer-events-none block size-full',
      broadcast:
        'classic-broadcast pointer-events-auto h-62 w-305 overflow-y-auto text-center font-game-heading text-[12px] leading-[1.2] font-bold',
      button:
        'classic-button pointer-events-auto size-full px-3 py-0 uppercase active:text-game-fg-interactive-hover aria-pressed:text-game-fg-interactive-hover aria-pressed:shadow-[inset_1px_1px_2px_currentColor]',
      channel:
        'classic-channel group pointer-events-auto bg-none shadow-none block size-full overflow-hidden bg-game-bg-backdrop p-0 text-left after:pointer-events-none after:absolute after:inset-x-8 after:bottom-7 after:h-73 after:rounded-[8px] after:bg-linear-to-b after:from-game-metal/50 after:to-game-metal-shadow/50',
      channelArt:
        'classic-channel-art absolute inset-x-0 top-0 bottom-80 block bg-(image:--channel-idle) bg-size-[191px_422px] bg-top-left bg-no-repeat group-hover:bg-(image:--channel-hover) group-focus-visible:bg-(image:--channel-hover) group-active:bg-(image:--channel-down) group-disabled:bg-(image:--channel-disabled)',
      channelLevel:
        'classic-channel-level absolute bottom-48 left-8 z-1 flex h-17 w-128 items-center border-t-2 border-game-display-rim bg-game-display-face-deep px-8 font-game-body text-[10px] font-bold tracking-[0.6px] text-game-fg-inverse uppercase [clip-path:polygon(0_0,86%_0,100%_100%,0_100%)]',
      channelName:
        'classic-channel-name absolute inset-x-8 bottom-7 z-1 flex h-41 items-center justify-between rounded-[0_6px_6px_6px] bg-game-button-face bg-(image:--game-gradient-button-face) pl-8 font-game-menu-value text-[18px] font-bold text-game-fg-default uppercase [&>b]:grid [&>b]:h-full [&>b]:w-47 [&>b]:place-items-center [&>b]:border-l [&>b]:border-game-metal-shadow',
      credits:
        'classic-credits pointer-events-auto relative block size-full overflow-hidden font-game-heading text-[length:var(--game-typo-credits-size)] leading-none font-bold text-game-fg-default focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-game-fg-inverse',
      creditsList:
        'classic-credits-list m-0 grid w-max list-none p-0 will-change-transform',
      creditsRow:
        'classic-credits-row box-border block h-16 max-w-600 cursor-default overflow-hidden px-4 leading-[16px] whitespace-pre hover:text-game-fg-list-hover data-selected:bg-game-bg-list-selected data-selected:text-game-fg-list-hover',
      dialog: 'classic-dialog absolute inset-0 bg-game-bg-scrim/35',
      list: 'classic-list pointer-events-auto block size-full overflow-auto font-game-body text-[12px] leading-none',
      login:
        'classic-login pointer-events-auto relative block h-600 w-800 overflow-hidden bg-cover font-game-menu-value text-game-menu-value leading-none font-normal text-game-fg-default uppercase',
      loginCaptcha:
        'classic-login-captcha absolute top-160 left-404 z-1 flex w-275 justify-center empty:hidden',
      loginDisplay:
        'classic-login-display absolute top-151 left-404 box-border flex h-185 w-275 flex-col gap-6 overflow-hidden px-10 py-8',
      loginLink:
        'classic-login-link pointer-events-auto absolute top-356 right-130 cursor-pointer appearance-none border-0 bg-transparent p-0 font-game-menu-value text-game-menu-value leading-none font-normal text-game-fg-default uppercase underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40',
      loginNews:
        'classic-login-news min-h-0 flex-1 overflow-y-auto font-game-body text-[12px] leading-[1.35] font-bold text-white normal-case [overflow-wrap:anywhere] empty:hidden',
      loginStatus:
        'classic-login-status shrink-0 text-center font-[Arial,Helvetica,sans-serif] text-[25px] leading-[1.1] font-bold text-white normal-case empty:hidden data-long:text-[15px]',
      menuFrame:
        'classic-menu-frame absolute h-600 w-800 origin-top-left overflow-hidden has-[.classic-lobby-mode]:[&_.classic-room-title]:w-228',
      menuStage:
        'classic-menu-stage fixed inset-0 overflow-hidden bg-game-rule data-match-overlay:bg-game-bg-scrim/35',
      meter: 'classic-meter block size-full border border-game-display-rim',
      notice:
        'classic-notice relative box-border h-178 w-400 overflow-hidden rounded-game-panel bg-game-metal bg-cover bg-center text-game-fg-default shadow-game-bevel-raised',
      offline:
        'classic-offline pointer-events-auto absolute top-172 left-24 box-border flex h-34 w-752 items-center gap-8 border-2 border-game-display-rim bg-game-display-face px-8 font-game-heading text-[12px] leading-none font-bold text-game-fg-display [border-style:ridge] [&_button]:w-auto [&_button]:shrink-0 [&_button]:px-8',
      offlineMeter:
        'classic-offline-meter relative block h-10 w-120 shrink-0 overflow-hidden border border-game-display-rim bg-game-bg-backdrop-deep before:absolute before:inset-0 before:origin-left before:scale-x-(--offline-progress) before:bg-game-fg-accent',
      offlineStatus:
        'classic-offline-status min-w-0 flex-1 truncate data-[tone=error]:text-game-fg-accent',
      onboarding:
        'classic-onboarding pointer-events-auto absolute top-158 left-0 block h-442 w-800 bg-no-repeat',
      onboardingAction: 'classic-onboarding-action block h-22 w-full shrink-0',
      onboardingBody:
        'classic-onboarding-body absolute top-41 left-21 box-border flex h-358 w-740 flex-col items-center justify-center gap-8 px-8 text-game-fg-display',
      onboardingCard:
        'classic-onboarding-card box-border flex min-w-0 flex-col items-center gap-6 border border-game-display-rim bg-game-display-face-soft p-8 [border-style:inset]',
      onboardingCardTitle:
        'classic-onboarding-card-title m-0 shrink-0 text-center font-game-menu-value text-[14px] leading-[16px] font-normal uppercase',
      onboardingDescription:
        'classic-onboarding-description m-0 h-30 w-full shrink-0 overflow-hidden text-center font-game-body text-[11px] leading-[15px] font-bold',
      onboardingGrid: 'classic-onboarding-grid grid w-full grid-cols-2 gap-12',
      onboardingHeading:
        'classic-onboarding-heading m-0 shrink-0 text-center font-game-body text-[12px] leading-[16px] font-bold',
      onboardingSettingsList:
        'classic-onboarding-settings-list m-0 grid w-full shrink-0 list-inside list-disc grid-cols-2 gap-x-8 p-0 font-game-body text-[10px] leading-[13px] font-bold [&>li]:truncate',
      onboardingThumb:
        'classic-onboarding-thumb block aspect-video w-300 shrink-0 border border-game-display-rim bg-game-bg-backdrop-deep object-cover [border-style:inset]',
      // The frame's own brushed metal from left of the baked CREDITS title (600..776, 4..36 in `bg_credit`; the Portuguese CRÉDITOS is the wider one).
      onboardingTitleCover:
        'classic-onboarding-title-cover absolute top-4 left-600 block h-32 w-176 bg-position-[-420px_-4px] bg-no-repeat',
      optionField:
        'classic-option-field grid min-h-25 grid-cols-[minmax(0,1fr)_minmax(0,min(156px,45%))] items-center gap-8 py-2 wrap-anywhere',
      optionGroup:
        'classic-option-group m-0 mb-10 min-w-0 border border-game-display-rim px-8 pt-5 pb-8 [border-style:inset] [&_legend]:px-5 [&_legend]:font-game-menu-value [&_legend]:text-[14px] [&_legend]:leading-[1.2] [&_legend]:font-normal [&_legend]:uppercase',
      optionLevers:
        'classic-option-levers pointer-events-auto absolute inset-[273px_37px_41px_227px] box-border overflow-auto overscroll-contain bg-linear-[to_top_right,var(--game-color-control-edge),var(--game-color-display-face-lobby)] p-10 font-game-heading text-[12px] leading-[1.2] font-bold text-game-fg-display focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-game-fg-inverse',
      optionSwitch:
        'classic-option-switch absolute top-195 left-232 h-19 w-186',
      results:
        'classic-results pointer-events-auto h-270 w-430 bg-game-bg-scrim text-game-fg-inverse [&_h2]:mb-24 [&_h2]:leading-[24px] [&_h2]:text-center [&_h2]:font-game-body [&_h2]:text-[21px] [&_h2]:font-bold [&_h2]:text-game-fg-accent [&_table]:w-full [&_table]:border-collapse [&_table]:typo-results-row [&_tr]:grid [&_tr]:grid-cols-[130px_repeat(3,60px)_1fr] [&_:is(td,th)]:p-0 [&_:is(td,th)]:text-left [&_:is(td,th)]:wrap-anywhere [&_tr>:first-child]:pl-21 [&_thead_th]:font-game-body [&_thead_th]:text-[12px] [&_thead_th]:leading-[14px] [&_thead_th]:whitespace-nowrap [&_thead_th]:font-bold [&_tbody_th]:font-normal',
      row: 'classic-row pointer-events-auto aria-pressed:text-game-fg-interactive-hover aria-pressed:shadow-[inset_0_0_0_2px_currentColor]',
      sandboxField: 'classic-sandbox-field grid gap-2',
      sandboxPanel:
        'classic-sandbox-panel pointer-events-auto absolute top-182 left-565 w-211 font-game-heading text-[12px] font-bold [&_form]:mt-4 [&_form]:grid [&_form]:gap-8 [&_form]:border-2 [&_form]:border-game-display-rim [&_form]:bg-game-display-face [&_form]:p-10 [&_form]:[border-style:ridge]',
      server:
        'classic-server relative inline-flex h-136 w-187 flex-col items-start overflow-hidden bg-linear-[112deg,var(--game-color-metal-lit),var(--game-color-metal-shadow)_49%,var(--game-color-metal-lit)] p-0 text-left align-top font-game-body text-[12px] text-game-fg-default before:absolute before:inset-x-7 before:top-6 before:h-52 before:border-2 before:border-game-display-rim before:[border-style:ridge] before:bg-linear-to-br before:from-game-display-face-bright before:to-game-display-face hover:before:from-game-display-face-light aria-pressed:before:from-game-display-face-light',
      serverBots:
        'classic-server-bots absolute top-98 left-7 w-79 border-2 border-game-display-rim bg-game-display-face px-4 py-6 [border-style:ridge]',
      serverCount: 'classic-server-count absolute top-36 left-16',
      serverHeading:
        'classic-server-heading absolute top-13 left-16 block w-154 truncate border-b border-current text-left',
      serverLock: 'classic-server-lock absolute top-87 left-78',
      serverMap:
        'classic-server-map absolute top-40 left-74 max-w-101 overflow-hidden text-[10px]',
      serverMode:
        'classic-server-mode absolute top-109 left-100 box-border w-76 truncate rounded-[2px] border border-game-metal-shadow bg-game-charge-mid px-3 py-2 text-center font-game-body text-[9px] leading-none font-bold tracking-[0.4px] text-game-fg-default uppercase',
      serverPreview:
        'classic-server-preview absolute top-67 left-98 block h-60 w-80',
      serverTurn:
        'classic-server-turn absolute top-66 left-7 w-79 border-2 border-game-display-rim bg-game-display-face px-4 py-6 [border-style:ridge]',
      transcript: 'classic-transcript leading-[20px] whitespace-pre-line',
      value:
        'classic-value block w-full truncate font-game-body text-[14px] leading-none text-game-fg-default data-[profile^=GuiBotzin01]:font-game-heading data-[profile^=GuiBotzin01]:text-[11px] data-[profile^=GuiBotzin01]:font-bold data-[profile^=GuiBotzin01a]:text-[12px] data-[profile^=GuiBotzin01c]:text-[16px] data-[profile^=GuiBotzin01d]:text-[20px] data-[profile^=GuiBotzin01f]:text-[18px] data-[profile^=GuiBotzin01h]:text-[10px] data-[profile^=GuiBotzin02]:font-game-menu-value data-[profile^=GuiBotzin02]:text-[9px] data-[profile^=GuiBotzin02a]:not-data-compact:text-[12px] data-[profile^=GuiBotzin02name]:text-[14px] data-[profile^=GuiBotzin02b]:text-[18px] data-[profile^=GuiBotzin02c]:text-[26px] data-[profile^=GuiBotzin03]:font-game-hud-label data-[profile^=GuiBotzin03]:text-[8px] data-[profile=GuiBotzin03WhiteTextProfile]:text-game-fg-inverse data-[profile=GuiBotzin03BlackTextProfile]:text-right data-[profile^=GuiBotzin04]:text-right data-[profile^=GuiBotzin04]:font-game-hud-weapon-name data-[profile^=GuiBotzin04]:text-[12px] data-[profile^=GuiBotzin04Left]:text-left data-[profile^=GuiBotzin05]:text-right data-[profile^=GuiBotzin05]:font-game-body data-[profile*=Center]:text-center data-compact:leading-[14px]'
    }
  }
});
