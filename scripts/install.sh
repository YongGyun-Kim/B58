#!/bin/sh
set -eu

REPO="YongGyun-Kim/B58"
INSTALL_DIR="${B58_INSTALL_DIR:-$HOME/.local/bin}"

if [ -n "${B58_RELEASE_URL:-}" ]; then
  BASE_URL="${B58_RELEASE_URL%/}"
elif [ -n "${B58_VERSION:-}" ]; then
  BASE_URL="https://github.com/$REPO/releases/download/v${B58_VERSION#v}"
else
  BASE_URL="https://github.com/$REPO/releases/latest/download"
fi

fail() {
  echo "B58을 설치하지 못했어요. $1" >&2
  exit 1
}

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "macOS와 Linux에서만 설치할 수 있어요." ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch=arm64 ;;
  x86_64 | amd64) arch=x64 ;;
  *) fail "arm64와 x64 기기에서만 설치할 수 있어요." ;;
esac
asset="b58-$os-$arch.gz"

command -v curl >/dev/null 2>&1 || fail "curl이 필요해요."
command -v gunzip >/dev/null 2>&1 || fail "gunzip이 필요해요."
if command -v sha256sum >/dev/null 2>&1; then
  sha256() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
  fail "sha256sum이나 shasum이 필요해요."
fi

mkdir -p "$INSTALL_DIR"
tmp=$(mktemp -d)
staging="$INSTALL_DIR/.b58-install-$$"
trap 'rm -rf "$tmp" "$staging"' EXIT

curl -fsSL -o "$tmp/$asset" "$BASE_URL/$asset" ||
  fail "실행 파일을 받지 못했어요. 주소: $BASE_URL/$asset"
curl -fsSL -o "$tmp/checksums.txt" "$BASE_URL/checksums.txt" ||
  fail "체크섬 파일을 받지 못했어요. 주소: $BASE_URL/checksums.txt"

expected=$(awk -v file="$asset" '$2 == file { print $1 }' "$tmp/checksums.txt")
[ -n "$expected" ] || fail "체크섬 파일에 $asset 항목이 없어요."
[ "$(sha256 "$tmp/$asset")" = "$expected" ] ||
  fail "받은 파일의 체크섬이 달라요. 다시 실행해 주세요."

gunzip -c "$tmp/$asset" >"$staging"
chmod 755 "$staging"
version=$("$staging" --version) ||
  fail "받은 실행 파일이 이 기기에서 실행되지 않아요."
mv -f "$staging" "$INSTALL_DIR/b58"
[ -e "$INSTALL_DIR/B58" ] || ln -s b58 "$INSTALL_DIR/B58"

echo "B58 $version 설치를 마쳤어요. 위치: $INSTALL_DIR/b58"
case ":$PATH:" in
  *":$INSTALL_DIR:"*) ;;
  *) echo "PATH에 설치 폴더를 추가해 주세요: export PATH=\"$INSTALL_DIR:\$PATH\"" ;;
esac
echo "새 버전은 b58 update로 받아요."
