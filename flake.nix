{
  description = "Oatara local-first meeting notes";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems =
        f:
        nixpkgs.lib.genAttrs systems (
          system:
          f (
            import nixpkgs {
              inherit system;
            }
          )
        );
    in
    {
      devShells = forAllSystems (
        pkgs:
        let
          linuxDeps = pkgs.lib.optionals pkgs.stdenv.isLinux [
            pkgs.gtk4
            pkgs.webkitgtk_6_0
            pkgs.libsoup_3
            pkgs.libsecret
          ];
        in
        {
          default = pkgs.mkShell {
            packages =
              with pkgs;
              [
                go
                bun
                nodejs
                pkg-config
                cmake
                clang
                gnumake
              ]
              ++ linuxDeps;
            shellHook = ''
              export CGO_ENABLED=1
              export GDK_BACKEND="''${GDK_BACKEND:-wayland,x11}"
            '';
          };
        }
      );
    };
}
