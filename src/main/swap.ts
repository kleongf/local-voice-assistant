/**
 * Puts the new version in the place of the old one, once the app has closed.
 *
 * The old version is kept until the new one shows its window and deletes it.
 * If the new one closes before that, the old one is put back, together with
 * the chats as they were, because it cannot read a database that the new one
 * has upgraded.
 */
export const SWAP = `
pid=$1 app=$2 new=$3 folder=$4 version=$5
shift 5
old="$folder/old.app"
data=$(dirname "$folder")

running() {
  case "$(ps -axww -o command=)" in
    *"$app/Contents/MacOS/"*) return 0 ;;
  esac
  return 1
}

waited=0
while kill -0 "$pid" 2>/dev/null; do
  waited=$((waited + 1))
  [ $waited -gt 300 ] && exit 1
  sleep 0.2
done

for file in chats.db chats.db-wal chats.db-shm; do
  if [ -e "$data/$file" ] && ! cp -p "$data/$file" "$folder/$file"; then
    open -n "$app" "$@"
    exit 1
  fi
done

put_back() {
  mv "$old" "$app"
  echo "$version" > "$folder/failed"
  open -n "$app" "$@"
  exit 1
}

if ! mv "$app" "$old"; then
  echo "$version" > "$folder/failed"
  open -n "$app" "$@"
  exit 1
fi
mv "$new" "$app" || put_back "$@"
open -n "$app" "$@"

seconds=0 missing=0
while [ $seconds -lt 120 ]; do
  sleep 1
  seconds=$((seconds + 1))
  [ -e "$old" ] || exit 0
  if running; then missing=0; else missing=$((missing + 1)); fi
  if [ $missing -ge 8 ]; then
    mv "$app" "$folder/broken.app"
    rm -f "$data/chats.db-wal" "$data/chats.db-shm"
    for file in chats.db chats.db-wal chats.db-shm; do
      [ -e "$folder/$file" ] && cp -p "$folder/$file" "$data/$file"
    done
    put_back "$@"
  fi
done
`;
