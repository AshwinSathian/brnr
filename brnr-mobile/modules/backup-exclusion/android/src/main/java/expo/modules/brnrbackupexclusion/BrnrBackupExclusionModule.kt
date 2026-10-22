package expo.modules.brnrbackupexclusion

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Android backups are disabled app-wide (android.allowBackup = false in app.json), so there
// is nothing to mark per directory. The function exists so JS can call it on both platforms.
class BrnrBackupExclusionModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BrnrBackupExclusion")

    Function("excludeFromBackup") { _: String -> true }
  }
}
