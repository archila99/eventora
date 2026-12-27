"""Types the answers of an operator command into a real terminal, as the operator does. Reads passwords from the environment.

    type-answers.py admin          creates the first administrator
    type-answers.py erase EMAIL    erases an account
    type-answers.py export EMAIL   saves a copy of what is stored about a person
"""
import os
import pty
import sys

admin, password = os.environ["ACCEPTANCE_ADMIN"], os.environ["ACCEPTANCE_PASSWORD"]
if sys.argv[1] == "admin":
    command = ["docker", "compose", "exec", "app", "node", "dist/cli/createAdmin.js"]
    answers = [(b"Email: ", admin), (b"Name: ", "Acceptance Admin"), (b"characters): ", password), (b"(hidden): ", password)]
else:
    command = ["deploy/account.sh"]
    answers = [(b"administrator email: ", admin), (b"(hidden): ", password), (b"Action: ", sys.argv[1]), (b"(email or ID): ", sys.argv[2])]
    if sys.argv[1] == "erase":
        answers += [(b"(yes or no): ", "no"), (b"to continue: ", "erase " + sys.argv[2])]
pid, terminal = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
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
