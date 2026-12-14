use inkstone_lib::{resolve_update_mode, RELEASES_LATEST_URL};

#[test]
fn resolves_in_place_install_first_for_all_desktop_platforms() {
    assert_eq!(resolve_update_mode("macos", false), "install");
    assert_eq!(resolve_update_mode("windows", false), "install");
    assert_eq!(resolve_update_mode("linux", true), "install");
    assert_eq!(resolve_update_mode("linux", false), "install");
    assert_eq!(resolve_update_mode("ios", false), "download");
    assert_eq!(
        RELEASES_LATEST_URL,
        "https://github.com/hstarorg/Inkstone/releases/latest"
    );
}
