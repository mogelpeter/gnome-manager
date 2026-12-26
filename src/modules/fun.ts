import { randomInt } from 'node:crypto'
import { ApplicationCommandOptionType as O } from 'discord.js'
import type { Module } from '../ctx.ts'
import { card } from '../lib/reply.ts'

export const fun: Module = {
  commands: [{
    // Same as in Redbot: 1 to 100 unless a number is given. Discord checks the limits before the command arrives.
    data: { name: 'roll', description: 'Roll a random number', contexts: [0], options: [{ name: 'number', description: 'Highest possible number, 100 if empty', type: O.Integer, min_value: 2, max_value: 1_000_000_000_000 }] },
    run: i => i.reply(card(`${i.user} 🎲 ${randomInt(1, (i.options.getInteger('number') ?? 100) + 1).toLocaleString('en-US')} 🎲`, 'fun')),
  }],
}
