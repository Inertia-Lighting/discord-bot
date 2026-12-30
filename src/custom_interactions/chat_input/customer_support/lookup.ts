/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import { DefaultArgs } from '@prisma/client/runtime/client'
import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'
import { Prisma } from '@/lib/prisma/browser.js'
import prisma from '@/lib/prisma_client.js'
import { ellipseString } from '@/utilities/index.js'

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
  identifier: 'lookup',
  type: Discord.InteractionType.ApplicationCommand,
  data: {
    type: Discord.ApplicationCommandType.ChatInput,
    description: 'Used by staff to lookup a user\'s database record.',
    options: [
      {
        name: 'discord',
        type: Discord.ApplicationCommandOptionType.Subcommand,
        description: 'Uses discord ids to lookup a user.',
        options: [
          {
            name: 'user',
            type: Discord.ApplicationCommandOptionType.User,
            description: 'The discord user to lookup.',
            required: true,
          },
          {
            name: 'properties',
            type: Discord.ApplicationCommandOptionType.String,
            description: 'Properties of the user to look up',
            choices: [
              { name: 'General', value: 'general' },
              { name: 'Transactions', value: 'transactions' },
              { name: 'Transfers', value: 'transfers' },
              { name: 'Punishments', value: 'punishments' }
            ],
            required: false,
          },
          {
            name: 'ephemeral',
            type: Discord.ApplicationCommandOptionType.Boolean,
            description: 'Whether only you can see the reply, defaults to true.',
            required: false,
          },
        ],
      }, {
        name: 'roblox',
        type: Discord.ApplicationCommandOptionType.Subcommand,
        description: 'Uses roblox ids to lookup a user.',
        options: [
          {
            name: 'user',
            type: Discord.ApplicationCommandOptionType.String,
            description: 'The roblox user id to lookup.',
            required: true,
          },
          {
            name: 'properties',
            type: Discord.ApplicationCommandOptionType.String,
            description: 'Properties of the user to look up',
            choices: [
              { name: 'General', value: 'general' },
              { name: 'Transactions', value: 'transactions' },
              { name: 'Transfers', value: 'transfers' },
              { name: 'Punishments', value: 'punishments' }
            ],
            required: false,
          },
          {
            name: 'ephemeral',
            type: Discord.ApplicationCommandOptionType.Boolean,
            description: 'Whether only you can see the reply, defaults to true.',
            required: false,
          },
        ],
      },

    ],
  },
  metadata: {
    required_run_context: CustomInteractionRunContext.Guild,
    required_access_level: CustomInteractionAccessLevel.Staff,
  },
  handler: async (discord_client, interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (!interaction.inCachedGuild()) return;
    if (!interaction.channel) return;

    const subcommand_name = interaction.options.getSubcommand(true);
    const selection = interaction.options.getString('properties', false) as 'general' | 'transactions' | 'transfers' | 'punishments'
    const respond_as_ephemeral: boolean = interaction.options.getBoolean('ephemeral', false) ?? true; // default to true

    await interaction.deferReply({ flags: respond_as_ephemeral ? ['Ephemeral'] : [] });

    let user_id: string;
    switch (subcommand_name) {
      case 'discord': {
        user_id = interaction.options.getUser('user', true).id;

        break;
      }

      case 'roblox': {
        user_id = interaction.options.getString('user', true);

        break;
      }

      default: {
        throw new Error(`Unknown subcommand name: ${subcommand_name}`);
      }
    }

    const user_id_regex = /^\d+$/;
    if (!user_id_regex.test(user_id)) {
      await interaction.editReply({
        content: 'You supplied an invalid user id.',
      });

      return;
    }

    /* fetch blacklisted user data */
    const includeOptions: Prisma.UserInclude<DefaultArgs> = {};

    switch (selection) {
      case 'punishments': {
        includeOptions.issuedPunishments = true;
        includeOptions.receivedPunishments = true;
        break;
      }
      case 'transactions': {
        includeOptions.transactions = {
          select: {
            productCode: true,
            purchaseId: true,
            oneTimeTransferUsed: true,
            transactionType: true,
            updatedAt: true,
            createdAt: true,
          }
        };
        includeOptions.receivedPunishments = true
        break;
      }
      case 'transfers': {
        includeOptions.Transfers = true;
        includeOptions.receivedPunishments = true
        break;
      }
      default: {
        includeOptions.receivedPunishments = true
        break;
      }
    }

    const userData = await prisma.user.findFirst({
      where: {
        OR: [
          { discordId: user_id },
          { robloxId: user_id }
        ]
      },
      include: includeOptions,
    });
    const blacklists = userData?.receivedPunishments.filter((punishment) => punishment.punishmentType === 'blacklist') ?? [];

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const user_data_json = JSON.stringify(userData ? (({ id, ...rest }) => rest)(userData) : 'user not found in database', null, 2);

    /* discord only allows 4096 characters in a description, so longer records are sent as a file */
    const user_data_block = `\`\`\`json\n${Discord.cleanCodeBlockContent(user_data_json)}\n\`\`\``;
    const user_data_fits = user_data_block.length <= 4096;

    /* send the user document */
    await interaction.editReply({
      embeds: [
        ...(blacklists.length > 0 ? [
          CustomEmbed.from({
            color: CustomEmbed.Color.Red,
            author: {
              icon_url: `${discord_client.user.displayAvatarURL({ forceStatic: false })}`,
              name: 'Inertia Lighting | User Blacklist System',
            },
            description: [
              '**User is blacklisted from using products!**',
              ...blacklists.slice(0, 3).map((blacklist) => `- ${Discord.escapeMarkdown(ellipseString(blacklist.punishmentReason, 256))}`),
              ...(blacklists.length > 3 ? [`- and ${blacklists.length - 3} more`] : []),
            ].join('\n'),
          }),
        ] : []),
        CustomEmbed.from({
          author: {
            icon_url: `${discord_client.user.displayAvatarURL({ forceStatic: false })}`,
            name: 'Inertia Lighting | User Lookup System',
          },
          description: user_data_fits ? user_data_block : 'This record is too long for a message, so it is attached as a file.',
        }),
      ],
      files: user_data_fits ? [] : [
        new Discord.AttachmentBuilder(Buffer.from(user_data_json), { name: `user_${user_id}.json` }),
      ],
    });
  },
});
