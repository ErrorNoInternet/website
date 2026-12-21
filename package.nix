{ lib, rustPlatform }:
rustPlatform.buildRustPackage {
  pname = "website";
  version = "0.1.0";

  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./Cargo.lock
      ./Cargo.toml
      ./public
      ./src
    ];
  };

  cargoLock.lockFile = ./Cargo.lock;

  postInstall = ''
    mkdir -p $out/share
    cp -r public $out/share/website
  '';

  meta.mainProgram = "website";
}
