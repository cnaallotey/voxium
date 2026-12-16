import org.jetbrains.intellij.platform.gradle.IntelliJPlatformType
import org.jetbrains.intellij.platform.gradle.TestFrameworkType
import org.jetbrains.intellij.platform.gradle.tasks.PrepareSandboxTask
import org.jetbrains.intellij.platform.gradle.tasks.VerifyPluginTask

plugins {
    java
    id("org.jetbrains.intellij.platform") version "2.20.1"
}

group = "tech.clientra.voxium"
version = "0.0.1"

/** The oldest release supported, and the current one in an IDE without Java support, so that only the platform is needed. */
val oldestIde = "2024.3.7"
val currentPyCharm = "2026.3.1"
val currentPyCharmBuild = "263.8311.194"

repositories {
    mavenCentral()
    intellijPlatform { defaultRepositories() }
}

java {
    // What IDEs from 2024.2 on run. Newer ones run on a newer Java, which reads the same classes.
    toolchain { languageVersion = JavaLanguageVersion.of(21) }
}

dependencies {
    intellijPlatform {
        intellijIdeaCommunity(oldestIde)
        pluginVerifier("1.411")
        testFramework(TestFrameworkType.Platform)
    }
    testImplementation("junit:junit:4.13.2")
}

intellijPlatform {
    // Java without GUI designer forms needs no instrumentation, and one page of settings no index built by an IDE.
    instrumentCode = false
    buildSearchableOptions = false
    pluginConfiguration {
        ideaVersion {
            sinceBuild = "243"
            // Not limited: the verifier says which newer IDEs it works in.
            untilBuild = provider { null }
        }
    }
    pluginVerification {
        failureLevel = listOf(
            VerifyPluginTask.FailureLevel.COMPATIBILITY_PROBLEMS,
            VerifyPluginTask.FailureLevel.INVALID_PLUGIN,
            VerifyPluginTask.FailureLevel.MISSING_DEPENDENCIES,
            VerifyPluginTask.FailureLevel.INTERNAL_API_USAGES,
            VerifyPluginTask.FailureLevel.SCHEDULED_FOR_REMOVAL_API_USAGES,
            VerifyPluginTask.FailureLevel.OVERRIDE_ONLY_API_USAGES,
            VerifyPluginTask.FailureLevel.NON_EXTENDABLE_API_USAGES,
        )
        ides {
            create(IntelliJPlatformType.IntellijIdeaCommunity, oldestIde)
            create(IntelliJPlatformType.PyCharm, currentPyCharm)
        }
    }
}

// `runIde` starts the oldest IDE and this the current one, each in a sandbox of its own.
intellijPlatformTesting.runIde.register("runCurrentIde") {
    type = IntelliJPlatformType.PyCharm
    version = currentPyCharm
}

// `test` runs in the oldest IDE and this in the current one, with the test framework of that release.
intellijPlatformTesting.testIde.register("testCurrentIde") {
    type = IntelliJPlatformType.PyCharm
    version = currentPyCharm
    task {
        // Without these Gradle finds no tests, runs none and reports success.
        val tests = sourceSets.test.get()
        testClassesDirs = tests.output.classesDirs
        classpath += tests.output
        // The test framework needs a class that IntelliJ IDEA has and PyCharm leaves out.
        classpath += files(intellijPlatform.platformPath.resolve("lib/idea_rt.jar"))
    }
}

dependencies {
    // Only these files: what else they depend on is in the IDE itself.
    "intellijPlatformTestDependencies_testCurrentIde"("org.opentest4j:opentest4j:1.3.0")
    for (part in listOf("test-framework", "test-framework-core", "test-framework-common", "test-framework-team-city")) {
        "intellijPlatformTestDependencies_testCurrentIde"(
            "com.jetbrains.intellij.platform:$part:$currentPyCharmBuild@jar",
        )
    }
}

val engineFile = layout.buildDirectory.file("engine/voxium-engine.mjs")

/** The engine of packages/core and packages/vscode in one file, which the plugin runs with Node. */
val bundleEngine by tasks.registering(Exec::class) {
    inputs.files(fileTree("engine") { exclude("node_modules") }, fileTree("../core/src"), fileTree("../vscode/src"))
        .withPathSensitivity(PathSensitivity.RELATIVE)
    outputs.file(engineFile)
    commandLine("node", file("engine/bundle.mjs").path, engineFile.get().asFile.path)
}

tasks {
    withType<JavaCompile>().configureEach {
        options.encoding = "UTF-8"
        options.compilerArgs.addAll(listOf("-Xlint:all,-processing,-serial,-classfile", "-Werror"))
    }
    // Beside the plugin's lib folder and not in its jar, since Node runs a file.
    // Every sandbox: the plugin's zip, the tests and runIde each have their own.
    withType<PrepareSandboxTask>().configureEach { from(bundleEngine) { into("voxium/engine") } }
    withType<Test>().configureEach {
        dependsOn(bundleEngine)
        systemProperty("voxium.test.engine", engineFile.get().asFile.path)
    }
}
