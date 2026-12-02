# Sourced by start.sh. Honor a chosen JDK; otherwise discover JDK 21 or 23 on macOS.
jdk_ok() {
  local version
  version=$("$1" -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -1)
  [[ -n "$version" && "$version" -ge 21 ]]
}
if [[ -z "${JAVA_HOME:-}" && -x /usr/libexec/java_home ]]; then
  for major in 21 23 22; do
    for candidate in "$(/usr/libexec/java_home -v "$major" 2>/dev/null || true)" \
        /opt/homebrew/Cellar/openjdk*/"$major".*/libexec/openjdk.jdk/Contents/Home \
        /usr/local/Cellar/openjdk*/"$major".*/libexec/openjdk.jdk/Contents/Home; do
      if [[ -x "$candidate/bin/javac" ]] && jdk_ok "$candidate/bin/java"; then
        export JAVA_HOME="$candidate"
        break 2
      fi
    done
  done
fi
if [[ -n "${JAVA_HOME:-}" ]]; then export PATH="$JAVA_HOME/bin:$PATH"; fi
if ! command -v javac >/dev/null || ! jdk_ok java; then
  echo '请将 JAVA_HOME 指向 JDK 21（本项目也可用 JDK 23）。' >&2
  exit 1
fi
