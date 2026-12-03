{
  "permissions": {
    "allow": [
      "Bash({{cmd.test}})",
      "Bash({{cmd.lint}})",
      "Bash({{cmd.build}})",
      "Bash(git status)", "Bash(git diff *)", "Bash(git log *)", "Bash(git branch *)"
    ],
    "deny": [
      "Read(./.env)", "Read(./.env.*)",
      "Bash(git push *)", "Bash(rm -rf *)"
    ]
  }
}
