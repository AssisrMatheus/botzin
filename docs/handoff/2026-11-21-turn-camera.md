# Turn camera handoff

> **Status:** Built

The match camera cuts to the dying bot after the followed projectile disappears. It holds the bot's last framed
position after destruction until item focus or the next turn. The first chase draw of a new turn uses the incoming
bot's heading and aim and clears the previous free-look angles. The camera reads the existing render snapshot.

The 60 camera tests passed, including a lethal impact with a pending item spawn and two chase handoffs with
different bot headings. Repository typecheck and tests passed. Repository lint and formatting checks reported existing issues outside the changed files.
