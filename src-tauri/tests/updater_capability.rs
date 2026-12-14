use inkstone_lib::{resolve_update_mode, RELEASES_LATEST_URL};

#[test]
fn resolves_in_place_install_only_for_windows_and_linux_appimage() {
    assert_eq!(resolve_update_mode("windows", false), "install");
    assert_eq!(resolve_update_mode("linux", true), "install");
    assert_eq!(resolve_update_mode("linux", false), "download");
    assert_eq!(resolve_update_mode("macos", false), "download");
    assert_eq!(
        RELEASES_LATEST_URL,
        "https://github.com/hstarorg/Inkstone/releases/latest"
    );
}
