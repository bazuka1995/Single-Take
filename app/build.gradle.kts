plugins { alias(libs.plugins.android.application) }

// Each build on GitHub gets a higher number, so it installs over the last one.
val build = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1

android {
    namespace = "dev.singletake"
    compileSdk = 37
    compileSdkMinor = 2

    defaultConfig {
        applicationId = "dev.singletake"
        minSdk = 29
        targetSdk = 36
        versionCode = build
        versionName = "0.1.$build"
    }

    // One key kept with the project, so a build from any computer updates the copy on the phone.
    signingConfigs {
        getByName("debug") {
            storeFile = file("debug.keystore"); storePassword = "android"; keyAlias = "androiddebugkey"; keyPassword = "android"
        }
    }
    buildTypes {
        getByName("release") { isMinifyEnabled = false; signingConfig = signingConfigs.getByName("debug") }
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity)
    implementation(libs.coroutines)
    // Gemini Nano, through AICore. The model lives in the system, so this adds little to the app.
    implementation(libs.mlkit.genai.prompt)
}
