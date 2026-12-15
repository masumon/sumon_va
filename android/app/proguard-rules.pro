# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# react-native-reanimated
-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }

# Add any project specific keep options here:

# @generated begin expo-build-properties - expo prebuild (DO NOT MODIFY)
# Keep ML Kit text-recognizer classes resolved dynamically by react-native-image-analysis.
-keep class com.google.mlkit.vision.text.** { *; }

# react-native-image-analysis reaches for ML Kit's optional subject-segmentation classes
# (deliberately not installed — we only call analyzeImage for text).
-dontwarn com.google.mlkit.vision.segmentation.subject.**

# AppLoaderProvider.createLoader() finds RNHeadlessAppLoader by name for background tasks.
-keep class expo.modules.adapters.react.apploader.RNHeadlessAppLoader { *; }

# @generated end expo-build-properties
# On-phone small AI (llama.rn): JNI looks these classes up by name.
-keep class com.rnllama.** { *; }
