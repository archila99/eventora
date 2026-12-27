"""Types the answers of createAdmin into a real terminal, as the operator does. Reads the password from the environment."""
import os
import pty
import sys

answers = [(b"Email: ", os.environ["ACCEPTANCE_ADMIN"]), (b"Name: ", "Acceptance Admin"),
           (b"characters): ", os.environ["ACCEPTANCE_PASSWORD"]), (b"(hidden): ", os.environ["ACCEPTANCE_PASSWORD"])]
pid, terminal = pty.fork()
if pid == 0:
    os.execvp("docker", ["docker", "compose", "exec", "app", "node", "dist/cli/createAdmin.js"])
seen = b""
while True:
    try:
        chunk = os.read(terminal, 1024)
    except OSError:
        break
    if not chunk:
        break
    sys.stdout.buffer.write(chunk)
    seen += chunk
    if answers and answers[0][0] in seen:
        os.write(terminal, answers.pop(0)[1].encode() + b"\r")
        seen = b""
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
