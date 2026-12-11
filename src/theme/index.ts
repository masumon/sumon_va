// ── Sumon VA · design system · owner-approved demo look (2026-12-09) ────────────────────────────────
// Pale sage ground, white cards, deep-green hero/nav (#073B2E), lime accent (#C8F169) and pastel
// mint/blue/peach/lavender/pink tiles. Dark = deep green-charcoal with the same lime. This file is
// the single source of truth — there is no second palette anywhere.

/** The demo's fixed brand colours. They do not flip with light/dark: the hero, bottom bar and voice
 *  screen stay deep green with lime in both, exactly as in the approved demo. */
export const brand={deepGreen:'#073B2E',green2:'#07503C',deepest:'#052E25',lime:'#C8F169',limeInk:'#173D08',mint:'#DDF2DF',blue:'#DCEBFF',peach:'#FFE7D3',lavender:'#E9E2FF',pink:'#FFE0E8',yellow:'#FFF0BF'} as const;

// Font family names as registered in app/_layout.tsx (weight-named — do not rely on fontWeight
// with custom families on Android; pick the family that carries the weight you want).
export const fonts={regular:'NotoSansBengali_400Regular',medium:'NotoSansBengali_500Medium',semibold:'NotoSansBengali_600SemiBold',bold:'NotoSansBengali_700Bold',numRegular:'Inter_400Regular',numMedium:'Inter_500Medium',numSemibold:'Inter_600SemiBold',numBold:'Inter_700Bold'} as const;

// textMuted meets WCAG AA (>=4.5:1) for body text on `surface`/`background` while
// staying visibly lighter than textSecondary so the hierarchy survives.
// `surface` is a whisper-tinted off-white — never a stark #FFF against the cool paper.
//
// `primary` is sampled from the logo file itself (#0C3C85), not picked to look like it.
// It used to be a brighter sapphire that belonged to no other part of the app: the
// launcher icon, the splash, the notification shade and the PDF header were all the deep
// navy while every button inside was two shades lighter — close enough to read as a
// printing error rather than a choice. As a side benefit white-on-navy is ~9:1 against
// white where the old blue was ~6:1, so every primary button got more legible.
//
// The dark palette's `primary` stays a light tint (#7AA2FF) on purpose — #0C3C85 on a
// near-black background is all but invisible. Dark mode carries the brand in its hue,
// not its lightness.
// textMuted, accent, success and warning were each darkened just enough to clear the
// WCAG AA 4.5:1 text-contrast floor against `background` (verified by computing real
// relative-luminance contrast ratios, not eyeballed) — hue kept, lightness trimmed.
export const lightColors={background:'#EEF3EC',surface:'#FFFFFF',surfaceMuted:'#F6F9F3',surfaceSunken:'#E3EADF',primary:'#073B2E',primaryPressed:'#052E25',primaryTint:'#DDF2DF',onPrimary:'#FFFFFF',accent:'#3E6B0F',textPrimary:'#10231C',textSecondary:'#3D4F45',textMuted:'#5C6B61',border:'#E3EADF',borderStrong:'#C4D3BE',success:'#177245',warning:'#96600A',danger:'#C93B3B',info:'#2563B8',overlay:'rgba(5, 35, 27, 0.5)'} as const;
export const darkColors={background:'#0C1A15',surface:'#16261F',surfaceMuted:'#1B2F26',surfaceSunken:'#0A1511',primary:'#C8F169',primaryPressed:'#A9DC55',primaryTint:'#1D3D2C',onPrimary:'#173D08',accent:'#C8F169',textPrimary:'#EEF6EC',textSecondary:'#C9DCCB',textMuted:'#A7B8AB',border:'#284035',borderStrong:'#3D5A49',success:'#6FD598',warning:'#F2C14E',danger:'#FF9A9A',info:'#8FC1F5',overlay:'rgba(0, 0, 0, 0.66)'} as const;
// Low-light ("dim") mode: darker green-charcoal ground (saves OLED battery), soft text — easy on tired eyes at night.
export const dimColors={background:'#07110D',surface:'#101E17',surfaceMuted:'#16261E',surfaceSunken:'#050D09',primary:'#B9D97E',primaryPressed:'#9CC25F',primaryTint:'#1A2E22',onPrimary:'#14290A',accent:'#B9D97E',textPrimary:'#E4EDDF',textSecondary:'#B9C8B4',textMuted:'#8FA08C',border:'#22352A',borderStrong:'#33493A',success:'#7FBF92',warning:'#D9A64A',danger:'#E08A7B',info:'#86A9C6',overlay:'rgba(0, 0, 0, 0.78)'} as const;
export type ThemeColors={[K in keyof typeof lightColors]:string};
export type AppThemeMode='light'|'dark'|'dim';
export function getThemeColors(mode:AppThemeMode):ThemeColors{return mode==='dark'?darkColors:mode==='dim'?dimColors:lightColors;}
// NOTE: there is deliberately no `colors` export here any more. A single exported
// palette could only ever be the light one, so any screen importing it stayed light
// in dark/dim mode. Always take colours from useAppPreferences() (getThemeColors /
// getDesignColors for the chosen design + resolved mode).

// Ascending 4-pt-ish rhythm. `xxs`/`xs` are a deliberate alias (both 4) kept so call
// sites read intent ("hairline gap" vs "tight gap"); `mdPlus` (20) and `lgPlus` (40) are
// the two in-between steps. Order here is by value, not by name, on purpose.
export const spacing={xxs:4,xs:4,sm:8,smd:12,md:16,mdPlus:20,lg:24,xl:32,lgPlus:40,xxl:48} as const;
export const layout={compactHorizontal:16,regularHorizontal:24,contentMaxWidth:760,expandedNavWidth:104,compactNavHeight:76,minTouchTarget:48,iconButtonSize:48,snackbarMaxWidth:680,dialogMaxWidth:520,readableMaxWidth:420,feedbackZIndex:1000} as const;
export const breakpoints={compactWindow:600,mediumWindow:840,expandedNavigation:840,wideContent:900,largeWindow:1200} as const;
export type WindowSizeClass='compact'|'medium'|'expanded';
export function getWindowSizeClass(width:number):WindowSizeClass{return width<breakpoints.compactWindow?'compact':width<breakpoints.mediumWindow?'medium':'expanded';}

// Type scale — every token carries its own fontFamily so text never falls back to the
// system font. Screens may still add fontWeight; on Android the family wins, which is
// intentional (kills the "everything is 900" heaviness of the old build).
export const typography={
  // Line-heights carry a little extra headroom: Noto Sans Bengali sits taller than the
  // old face, and Bengali needs room above (ref/reph) and below (hasanta, ya-phala).
  label:{fontSize:13,lineHeight:19,letterSpacing:0.3,fontFamily:fonts.semibold},
  caption:{fontSize:13,lineHeight:19,fontFamily:fonts.medium},
  section:{fontSize:13,lineHeight:19,letterSpacing:0.4,fontFamily:fonts.semibold},
  meta:{fontSize:13.5,lineHeight:20,fontFamily:fonts.medium},
  input:{fontSize:16,lineHeight:24,fontFamily:fonts.regular},
  bodySmall:{fontSize:14.5,lineHeight:22,fontFamily:fonts.regular},
  body:{fontSize:15.5,lineHeight:25,fontFamily:fonts.regular},
  callout:{fontSize:15,lineHeight:22,fontFamily:fonts.medium},
  cardTitle:{fontSize:18,lineHeight:26,fontFamily:fonts.semibold},
  heading:{fontSize:21,lineHeight:29,fontFamily:fonts.semibold},
  dialogTitle:{fontSize:19,lineHeight:27,fontFamily:fonts.semibold},
  title:{fontSize:25,lineHeight:33,letterSpacing:-0.2,fontFamily:fonts.bold},
  titleLarge:{fontSize:27,lineHeight:36,letterSpacing:-0.3,fontFamily:fonts.bold},
  display:{fontSize:30,lineHeight:40,letterSpacing:-0.4,fontFamily:fonts.bold},
  numeric:{fontSize:15,lineHeight:20,fontFamily:fonts.numSemibold},
} as const;

export const radius={xs:8,sm:12,md:16,lg:20,xl:24,xxl:30,pill:999,chip:999,button:999,card:28,dialog:28,sheet:30} as const;
export const control={inputHeight:52,buttonHeight:54,rowMinHeight:64,iconSize:22,iconButtonSize:48,smallIconContainer:40,listIconContainer:44,searchHeight:56,textareaMinHeight:200,titleIconSize:48,previewCloseSize:48,chipHeight:48,heroBadge:96} as const;
export const icon={xs:16,sm:18,md:22,lg:28,xl:36} as const;
export const opacity={disabled:0.45,pressed:0.92,muted:0.64,overlay:0.36} as const;
export const border={thin:1,medium:2} as const;
export const motion={fast:120,standard:200,slow:300} as const;

// Elevation — hairline borders do the structural work; shadows stay subtle and are only
// meaningful on genuinely floating surfaces (dialog, snackbar, quick-capture, primary CTA).
export const elevation={
  soft:{shadowColor:'#073B2E',shadowOpacity:0.07,shadowRadius:12,shadowOffset:{width:0,height:2},elevation:1},
  card:{shadowColor:'#073B2E',shadowOpacity:0.09,shadowRadius:15,shadowOffset:{width:0,height:4},elevation:2},
  raised:{shadowColor:'#073B2E',shadowOpacity:0.13,shadowRadius:20,shadowOffset:{width:0,height:8},elevation:4},
  floating:{shadowColor:'#052E25',shadowOpacity:0.2,shadowRadius:24,shadowOffset:{width:0,height:14},elevation:10},
} as const;

// ── Accent families ────────────────────────────────────────────────────────────────────
// Retuned to low-chroma, sophisticated hues (no candy). Same shape in both modes so
// `ThemeAccents` can be indexed safely. base → emphasis · soft → container tint ·
// on → readable text/icon on `soft` · border → gentle container border.
export const lightAccents={
  green:{base:'#1E8A4C',soft:'#DDF2DF',on:'#177245',border:'#C2E4C6'},
  blue:{base:'#2E6FC2',soft:'#DCEBFF',on:'#2563B8',border:'#C3D9F7'},
  orange:{base:'#C96A1B',soft:'#FFE7D3',on:'#A8540F',border:'#F5D3B3'},
  yellow:{base:'#A87B00',soft:'#FFF0BF',on:'#7A5A00',border:'#F0DFA0'},
  red:{base:'#C93B3B',soft:'#FFE0E8',on:'#B03050',border:'#F5C3D1'},
  purple:{base:'#6C4FD0',soft:'#E9E2FF',on:'#5B3FC0',border:'#D5C9F7'},
} as const;
export const darkAccents={
  green:{base:'#6FD598',soft:'#1D3D2C',on:'#A9E8BE',border:'#2C5540'},
  blue:{base:'#8FC1F5',soft:'#1D3350',on:'#B5D4F8',border:'#2E4E73'},
  orange:{base:'#F2B27A',soft:'#45301E',on:'#F7CD9F',border:'#66482C'},
  yellow:{base:'#F2D98C',soft:'#4A3D16',on:'#F5E3AC',border:'#6E5C26'},
  red:{base:'#F5A9BE',soft:'#472633',on:'#F8C4D3',border:'#6B3A4C'},
  purple:{base:'#C9BFF5',soft:'#322A52',on:'#DCD3FA',border:'#4B4076'},
} as const;
export type AccentName=keyof typeof lightAccents;
export type AccentRole={base:string;soft:string;on:string;border:string};
export type ThemeAccents=typeof lightAccents|typeof darkAccents;
function warmDim(hex:string):string{const n=parseInt(hex.slice(1),16);const r=(n>>16)&255,g=(n>>8)&255,b=n&255;const k=0.78;const w=(v:number,t:number)=>Math.round(Math.min(255,(v*k)*0.85+t*0.15));return '#'+[w(r,216),w(g,176),w(b,128)].map((v)=>v.toString(16).padStart(2,'0')).join('');}
export const dimAccents=Object.fromEntries(Object.entries(darkAccents).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([kk,vv])=>[kk,typeof vv==='string'&&vv.startsWith('#')?warmDim(vv):vv]))])) as unknown as typeof darkAccents;
export function getThemeAccents(mode:AppThemeMode):ThemeAccents{return mode==='dark'?darkAccents:mode==='dim'?dimAccents:lightAccents;}
// NOTE: no `accents` export — same trap as `colors` above (it could only be the
// light set). Use getThemeAccents(mode) via useAppPreferences().

// ── Glass surfaces ─────────────────────────────────────────────────────────────────────
// Used ONLY on floating chrome (nav bar, dialog, snackbar) via expo-blur, always over an
// opaque scrim so text contrast never depends on what scrolls underneath. Never on
// content, editors, lists, or long-form text.
// `navSolid` is a near-opaque tinted surface for the Android bottom nav — it must never
// vanish or read as stark white (translucent Views over scrolling content can do both
// on aggressive OEMs). `navScrim` stays for the iOS BlurView's light tint.
export type GlassTokens={ tint:'light'|'dark'; intensity:number; scrim:string; navScrim:string; navSolid:string; dialog:string; border:string; highlight:string };
// Lower scrim so the blur is actually visible; a 1px top highlight sells the "glass" edge.
// navScrim is lighter still — the bottom bar reads as genuinely translucent, with the
// bumped BlurView intensity keeping labels legible over scrolling content.
// The bottom nav is intentionally the most translucent surface — a low scrim with a
// stronger blur so it reads as real glass while its solid-colour labels stay legible.
export const lightGlass:GlassTokens={ tint:'light', intensity:24, scrim:'rgba(255,255,255,0.72)', navScrim:'rgba(7,59,46,0.94)', navSolid:'#073B2E', dialog:'rgba(255,255,255,0.92)', border:'rgba(7,59,46,0.1)', highlight:'rgba(255,255,255,0.6)' };
export const darkGlass:GlassTokens={ tint:'dark', intensity:28, scrim:'rgba(22,38,31,0.72)', navScrim:'rgba(5,46,37,0.96)', navSolid:'#052E25', dialog:'rgba(22,38,31,0.92)', border:'rgba(255,255,255,0.1)', highlight:'rgba(255,255,255,0.12)' };
export function getGlassTokens(mode:AppThemeMode):GlassTokens{return mode==='light'?lightGlass:darkGlass;}

// Gradient stop pairs (from→to) — plain colour arrays; stop [0] is a safe solid fallback.
// The brand gradient is the demo hero: deep green lit from the top-left, white text throughout.
export const gradients={brand:['#07503C','#052E25'],heroBrand:['#07503C','#073B2E','#052E25'],hero:['#EEF3EC','#E3EADF'],sky:['#DCEBFF','#E9E2FF'],warmth:['#FFF0BF','#FFE7D3'],surfaceLight:['#FFFFFF','#F6F9F3'],surfaceDark:['#16261F','#0C1A15']} as const;
export type GradientName=keyof typeof gradients;

// Domain → colour mappings, centralized so screens stop re-implementing them.
export type PriorityToken='URGENT'|'HIGH'|'MEDIUM'|'LOW';
export type MemoryKindToken='NOTE'|'FACT'|'PREFERENCE'|'EVENT'|'REFLECTION';
export function priorityColor(colors:ThemeColors,priority:PriorityToken):string{return priority==='URGENT'?colors.danger:priority==='HIGH'?colors.warning:priority==='LOW'?colors.textMuted:colors.primary;}
export function priorityAccentName(priority:PriorityToken):AccentName{return priority==='URGENT'?'red':priority==='HIGH'?'orange':priority==='MEDIUM'?'blue':'green';}
export function memoryKindAccentName(kind:MemoryKindToken):AccentName{return kind==='FACT'?'blue':kind==='PREFERENCE'?'purple':kind==='EVENT'?'orange':kind==='REFLECTION'?'yellow':'green';}
// One refined icon per memory kind — used EVERYWHERE a memory is shown, so the crude
// generic "brain" glyph never appears. `MemoryLike` accepts a nullable kind for the
// places (assistant answer sources, unified search) that don't carry one.
export type MemoryKindIcon='note-text-outline'|'lightbulb-on-outline'|'heart-outline'|'calendar-star'|'thought-bubble-outline'|'bookmark-outline';
export function memoryKindIcon(kind:MemoryKindToken|null|undefined):MemoryKindIcon{
  switch(kind){
    case 'FACT':return 'lightbulb-on-outline';
    case 'PREFERENCE':return 'heart-outline';
    case 'EVENT':return 'calendar-star';
    case 'REFLECTION':return 'thought-bubble-outline';
    case 'NOTE':return 'note-text-outline';
    default:return 'bookmark-outline';
  }
}
