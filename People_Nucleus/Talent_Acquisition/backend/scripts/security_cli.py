"""
Generate a STAFF_PASSWORD_HASH.

    python security_cli.py hash

Prompts without echoing, prints the hash to paste into .env. The plaintext is
never written to disk, a file, or shell history — which is the whole point of
reading it from a prompt rather than taking it as an argv value.
"""
import getpass
import sys

from app.core import security


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] != "hash":
        print(__doc__)
        return 1
    pw = getpass.getpass("New staff password: ")
    if len(pw) < 12:
        print("Too short — use at least 12 characters.", file=sys.stderr)
        return 1
    if pw != getpass.getpass("Confirm: "):
        print("Passwords do not match.", file=sys.stderr)
        return 1
    print("\nAdd this line to backend/.env (and never commit it):\n")
    print(f"STAFF_PASSWORD_HASH={security.hash_password(pw)}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
