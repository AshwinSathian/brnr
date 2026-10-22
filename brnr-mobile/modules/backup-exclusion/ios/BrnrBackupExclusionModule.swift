import ExpoModulesCore

// Marks a directory as excluded from iCloud and iTunes backups (plan §8.3: session files
// must never be restored from a backup). Setting the flag on the directory covers its contents.
public class BrnrBackupExclusionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BrnrBackupExclusion")

    Function("excludeFromBackup") { (uri: String) -> Bool in
      guard var url = URL(string: uri), url.isFileURL else { return false }
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      do {
        try url.setResourceValues(values)
        let check = try url.resourceValues(forKeys: [.isExcludedFromBackupKey])
        return check.isExcludedFromBackup == true
      } catch {
        return false
      }
    }
  }
}
