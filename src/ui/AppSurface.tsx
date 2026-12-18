import { ActivityIndicator, AppState as RNAppState, Pressable, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { AppText as Text } from './AppText';
import { useEffect } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { AppIcon } from './AppIcon';
import { control, fonts, layout, radius, spacing, typography } from '../theme';
import { useAppPreferences } from '../app/AppPreferences';
import { useNocturnePalette } from './nocturne/NocturnePrimitives';
import { NOCTURNE_RADII } from '../theme/nocturne';

type AppCardProps={children:ReactNode;style?:StyleProp<ViewStyle>;elevated?:boolean};
export function AppCard({children,style,elevated=false}:AppCardProps){const{pal}=useNocturnePalette();void elevated;return <View style={[styles.card,{backgroundColor:pal.glass,borderColor:pal.glassBorder,borderRadius:NOCTURNE_RADII.card},style]}>{children}</View>}

type AppButtonProps={label:string;icon?:ComponentProps<typeof AppIcon>['name'];onPress:()=>void;variant?:'primary'|'secondary'|'danger'|'ghost';loading?:boolean;disabled?:boolean;accessibilityLabel?:string;style?:StyleProp<ViewStyle>};
export function AppButton({label,icon,onPress,variant='primary',loading=false,disabled=false,accessibilityLabel,style}:AppButtonProps){const{dark,pal,ctx}=useNocturnePalette();const disabledState=disabled||loading;const off=disabled&&!loading;
  // SUMONIX Nocturne buttons (.btn-primary / .btn-secondary / .btn-danger / ghost) — solid crisp emerald in light mode, rich translucent emerald in dark mode
  const primarySpec=dark?{grad:['rgba(16, 185, 129, 0.34)','rgba(5, 150, 105, 0.56)'] as [string,string],fg:'#ECFDF5',bd:'rgba(52, 211, 153, 0.54)'}:{grad:['#10B981','#059669'] as [string,string],fg:'#FFFFFF',bd:'#059669'};
  const v=variant==='primary'?primarySpec:variant==='danger'?{grad:[ctx.danger.cardStart,ctx.danger.soft] as [string,string],fg:ctx.danger.hi,bd:ctx.danger.border}:variant==='secondary'?{grad:[pal.glass,pal.glass] as [string,string],fg:pal.textPrimary,bd:pal.glassBorder}:{grad:null,fg:ctx.emerald.hi,bd:'transparent'};
  const foreground=off?pal.textMuted:v.fg;
  return <Pressable hitSlop={6} android_ripple={disabledState?undefined:{color:'rgba(128,128,128,0.16)'}} accessibilityRole="button" accessibilityLabel={accessibilityLabel??label} accessibilityState={{disabled:disabledState,busy:loading}} disabled={disabledState} onPress={onPress} style={({pressed})=>StyleSheet.flatten([styles.button,{backgroundColor:off?pal.glass:'transparent',borderColor:off?pal.glassBorder:v.bd,opacity:off?1:disabledState?.7:pressed?.82:1,borderRadius:NOCTURNE_RADII.btn,overflow:'hidden'},style])}>{v.grad&&!off?<LinearGradient pointerEvents="none" colors={v.grad} start={{x:0,y:0}} end={{x:1,y:1}} style={StyleSheet.absoluteFill}/>:null}{loading?<ActivityIndicator color={foreground}/>:icon?<AppIcon name={icon} size={18} color={foreground}/>:null}{!loading?<Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} maxFontSizeMultiplier={1.5} style={[styles.buttonText,{color:foreground}]}>{label}</Text>:null}</Pressable>}

type AppIconButtonProps={icon:ComponentProps<typeof AppIcon>['name'];onPress:()=>void;label:string;variant?:'neutral'|'primary'|'danger';disabled?:boolean;loading?:boolean;style?:StyleProp<ViewStyle>};
export function AppIconButton({icon,onPress,label,variant='neutral',disabled=false,loading=false,style}:AppIconButtonProps){const{pal,ctx}=useNocturnePalette();const color=variant==='danger'?ctx.danger.hi:variant==='primary'?ctx.emerald.hi:pal.textPrimary;const bd=variant==='danger'?ctx.danger.border:variant==='primary'?ctx.emerald.border:pal.glassBorder;return <Pressable hitSlop={8} android_ripple={disabled||loading?undefined:{color:'rgba(128,128,128,0.18)',borderless:false}} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled:disabled||loading,busy:loading}} disabled={disabled||loading} onPress={onPress} style={({pressed})=>[styles.iconButton,{backgroundColor:pal.glass,borderColor:bd,opacity:disabled||loading?.5:pressed?.78:1,overflow:'hidden'},style]}>{loading?<ActivityIndicator size="small" color={color}/>:<AppIcon name={icon} size={20} color={color}/>}</Pressable>}

type AppBadgeProps={label:string;tone?:'primary'|'success'|'warning'|'danger'|'neutral';style?:StyleProp<TextStyle>};
export function AppBadge({label,tone='neutral',style}:AppBadgeProps){const{pal,ctx}=useNocturnePalette();const t=tone==='primary'||tone==='success'?ctx.emerald:tone==='warning'?ctx.gold:tone==='danger'?ctx.danger:null;return <View style={[styles.badge,{backgroundColor:t?t.soft:pal.glass,borderColor:t?t.border:pal.glassBorder}]}><Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={[styles.badgeText,{color:t?t.hi:pal.textSecondary},style]}>{label}</Text></View>}

type AppSectionHeaderProps={title:string;description?:string;actionLabel?:string;onAction?:()=>void};
export function AppSectionHeader({title,description,actionLabel,onAction}:AppSectionHeaderProps){const{pal,ctx}=useNocturnePalette();return <View style={styles.sectionHeader}><View style={styles.sectionCopy}><Text maxFontSizeMultiplier={1.5} style={[styles.sectionTitle,{color:pal.textPrimary}]}>{title}</Text>{description?<Text style={[styles.sectionDescription,{color:pal.textMuted}]}>{description}</Text>:null}</View>{actionLabel&&onAction?<Pressable accessibilityRole="button" accessibilityLabel={actionLabel} onPress={onAction} style={({pressed})=>[styles.sectionAction,pressed&&styles.pressed]}><Text maxFontSizeMultiplier={1.4} style={[styles.sectionActionText,{color:ctx.emerald.hi}]}>{actionLabel}</Text><AppIcon name="chevron-right" size={17} color={ctx.emerald.hi}/></Pressable>:null}</View>}

type AppStateProps={title:string;description?:string;icon?:ComponentProps<typeof AppIcon>['name'];loading?:boolean;actionLabel?:string;onAction?:()=>void};
export function AppState({title,description,icon='information-outline',loading=false,actionLabel,onAction}:AppStateProps){const{pal,ctx}=useNocturnePalette();return <View style={styles.state} accessibilityRole={loading?'progressbar':undefined}>{loading?<ActivityIndicator size="large" color={ctx.emerald.base}/>:<View style={[styles.stateIcon,{backgroundColor:ctx.emerald.soft,borderWidth:1,borderColor:ctx.emerald.border}]}><AppIcon name={icon} size={26} color={ctx.emerald.hi}/></View>}<Text maxFontSizeMultiplier={1.6} style={[styles.stateTitle,{color:pal.textPrimary}]}>{title}</Text>{description?<Text style={[styles.stateDescription,{color:pal.textMuted}]}>{description}</Text>:null}{actionLabel&&onAction?<AppButton label={actionLabel} onPress={onAction} variant="secondary"/>:null}</View>}

// A calm placeholder for lists that are still loading — a few pulsing card-shaped bars.
// Reads as "content is coming" far better than a lone centre spinner. Honours reduce-motion
// (then the bars just sit still at a low opacity).
export function AppSkeletonList({rows=4}:{rows?:number}){
  const{reduceMotion,language}=useAppPreferences();
  const{pal}=useNocturnePalette();
  const pulse=useSharedValue(0.5);
  useEffect(()=>{
    if(reduceMotion){pulse.value=0.45;return;}
    const start=()=>{pulse.value=withRepeat(withTiming(0.85,{duration:820}),-1,true);};
    if(RNAppState.currentState==='active')start();
    const sub=RNAppState.addEventListener('change',(st)=>{if(st==='active')start();else{cancelAnimation(pulse);pulse.value=0.5;}});
    return()=>{sub.remove();cancelAnimation(pulse);};
  },[reduceMotion,pulse]);
  const shimmer=useAnimatedStyle(()=>({opacity:pulse.value}));
  return <View style={styles.skeletonWrap} accessibilityRole="progressbar" accessibilityLabel={language==='bn'?'আসছে':'Loading'}>
    {Array.from({length:rows}).map((_,i)=>(
      <Animated.View key={i} style={[styles.skeletonRow,{backgroundColor:pal.glass,borderColor:pal.glassBorder,borderRadius:NOCTURNE_RADII.card},shimmer]}>
        <View style={[styles.skeletonDot,{backgroundColor:pal.glassBorder}]}/>
        <View style={styles.skeletonLines}>
          <View style={[styles.skeletonLine,{backgroundColor:pal.glassBorder,width:'70%'}]}/>
          <View style={[styles.skeletonLine,{backgroundColor:pal.glassBorder,width:'40%'}]}/>
        </View>
      </Animated.View>
    ))}
  </View>;
}

const styles=StyleSheet.create({card:{borderWidth:1,borderRadius:radius.card,padding:18},
  skeletonWrap:{paddingHorizontal:spacing.lg,paddingTop:spacing.sm,gap:spacing.sm},
  skeletonRow:{minHeight:control.rowMinHeight,borderWidth:1,borderRadius:radius.card,padding:spacing.md,flexDirection:'row',alignItems:'center',gap:spacing.sm},
  skeletonDot:{width:46,height:46,borderRadius:16},
  skeletonLines:{flex:1,gap:spacing.sm},
  skeletonLine:{height:10,borderRadius:radius.pill},button:{minHeight:control.buttonHeight,minWidth:layout.minTouchTarget,maxWidth:'100%',borderWidth:1,borderRadius:radius.button,paddingHorizontal:spacing.mdPlus,alignItems:'center',justifyContent:'center',flexDirection:'row',gap:spacing.sm},buttonText:{fontSize:13,lineHeight:18,fontFamily:fonts.bold,flexShrink:1,textAlign:'center'},iconButton:{width:layout.iconButtonSize,height:layout.iconButtonSize,borderWidth:1,borderRadius:16,alignItems:'center',justifyContent:'center'},badge:{alignSelf:'flex-start',minHeight:22,paddingHorizontal:8,borderRadius:radius.pill,borderWidth:1,alignItems:'center',justifyContent:'center'},badgeText:{fontSize:10.5,lineHeight:14,fontFamily:fonts.bold},sectionHeader:{minHeight:layout.minTouchTarget,flexDirection:'row',alignItems:'center',gap:spacing.sm},sectionCopy:{flex:1,minWidth:0},sectionTitle:{fontSize:15,lineHeight:22,fontFamily:fonts.displayBold},sectionDescription:{fontSize:13.5,lineHeight:20,marginTop:2},sectionAction:{minHeight:layout.minTouchTarget,paddingHorizontal:spacing.xs,flexDirection:'row',alignItems:'center',gap:2},sectionActionText:{fontSize:13,fontFamily:fonts.bold},state:{alignItems:'center',justifyContent:'center',paddingHorizontal:spacing.lg,paddingVertical:spacing.xl,gap:spacing.sm},stateIcon:{width:64,height:64,borderRadius:22,alignItems:'center',justifyContent:'center'},stateTitle:{fontSize:15,lineHeight:22,fontFamily:fonts.displayBold,textAlign:'center'},stateDescription:{...typography.bodySmall,maxWidth:420,textAlign:'center'},pressed:{opacity:.78}});
