/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'
import { createNoteForUser } from '@/lib/notes/index.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'
import { fetchPermissions } from '@/utilities/permissions.js'

/* -------------------------------- Constants ------------------------------- */

enum IdentityType {
    Roblox = 'robloxId',
    // eslint-disable-next-line no-shadow
    Discord = 'discordId',
}

const identity_type_choices = [
    {
        name: 'Discord',
        value: IdentityType.Discord,
    }, {
        name: 'Roblox',
        value: IdentityType.Roblox,
    },
];

const regex_user_id_filter = /^\d{1,20}$/;

const identity_select = {
    discordId: true,
    robloxId: true,
};

/* -------------------------------- Functions ------------------------------- */

function identityEmbed(description: string[], color: number) {
    return CustomEmbed.from({
        color,
        title: 'Inertia Lighting | Identity Manager',
        description: description.join('\n'),
    });
}

function jsonBlock(title: string, data: object): string[] {
    return [`**${title}:**`, '```json', JSON.stringify(data, null, 4), '```'];
}

async function editReplyWithDatabaseError(
    interaction: Discord.ChatInputCommandInteraction,
    error: unknown,
): Promise<void> {
    console.trace(error);

    await interaction.editReply({
        embeds: [
            identityEmbed([
                'The database had a problem, nothing was changed.',
                '```',
                `${error}`.slice(0, 512), // limit the error message to 512 characters
                '```',
            ], CustomEmbed.Color.Red),
        ],
    });
}

/**
 * Tells the staff member what was done and writes it to the logging channel.
 */
async function finishIdentityChange(
    interaction: Discord.ChatInputCommandInteraction,
    { reply, log, details, reason }: {
        reply: string,
        log: string,
        details: string[],
        reason: string,
    },
): Promise<void> {
    const was_logged = await sendToLoggingChannel(interaction.client, config.logging_identity_manager_channel_id, identityEmbed([
        `${interaction.user} ${log}`,
        '',
        ...details,
        '**Reason:**',
        '```',
        Discord.cleanCodeBlockContent(reason),
        '```',
    ], CustomEmbed.Color.Brand));

    await interaction.editReply({
        embeds: [
            identityEmbed([
                reply,
                '',
                ...details,
                ...(was_logged ? [] : ['The change could not be written to the logging channel.']),
            ], CustomEmbed.Color.Green),
        ],
    });
}

async function changeSubcommand(
    interaction: Discord.ChatInputCommandInteraction,
): Promise<void> {
    const current_id_type = interaction.options.getString('current_id_type', true) as IdentityType;
    const current_id = interaction.options.getString('current_id', true);
    const new_id_type = interaction.options.getString('new_id_type', true) as IdentityType;
    const new_id = interaction.options.getString('new_id', true);
    const reason = interaction.options.getString('reason', true);

    if (!regex_user_id_filter.test(current_id) || !regex_user_id_filter.test(new_id)) {
        await interaction.editReply({
            embeds: [identityEmbed([`Invalid id given: \`${current_id}\` or \`${new_id}\``], CustomEmbed.Color.Yellow)],
        });

        return;
    }

    /* fetch the user to modify from the database */
    const db_user_data = await prisma.user.findFirst({
        where: {
            [current_id_type]: current_id,
        },
        select: identity_select,
    });

    if (!db_user_data) {
        await interaction.editReply({
            embeds: [identityEmbed([`Unable to find a user in the database with the ${current_id_type} \`${current_id}\`.`], CustomEmbed.Color.Yellow)],
        });

        return;
    }

    /* ensure that the new identity is not already in the database */
    const db_user_data_with_new_identity = await prisma.user.findFirst({
        where: {
            [new_id_type]: new_id,
        },
        select: identity_select,
    });

    if (db_user_data_with_new_identity) {
        await interaction.editReply({
            embeds: [
                identityEmbed([
                    'Specified new identity is already in the database.',
                    '',
                    ...jsonBlock('Identity', db_user_data_with_new_identity),
                ], CustomEmbed.Color.Red),
            ],
        });

        return;
    }

    let db_changed_user_data: typeof db_user_data;
    try {
        db_changed_user_data = await prisma.user.update({
            where: {
                discordId: db_user_data.discordId,
            },
            data: {
                [new_id_type]: new_id,
            },
            select: identity_select,
        });
    } catch (error) {
        await editReplyWithDatabaseError(interaction, error);

        return;
    }

    await createNoteForUser(db_changed_user_data, {
        note: `[SYSTEM]: Updated ${new_id_type} from ${db_user_data[new_id_type]} to ${new_id}.`,
        staffId: interaction.user.id,
    });

    await finishIdentityChange(interaction, {
        reply: 'Successfully updated the user\'s identity.',
        log: 'updated a user\'s identity.',
        details: [
            ...jsonBlock('Identity Before', db_user_data),
            ...jsonBlock('Changes Made', { [new_id_type]: new_id }),
        ],
        reason,
    });
}

async function addSubcommand(
    interaction: Discord.ChatInputCommandInteraction,
): Promise<void> {
    const new_roblox_id = interaction.options.getString('new_roblox_id', true);
    const new_discord_id = interaction.options.getString('new_discord_id', true);
    const reason = interaction.options.getString('reason', true);

    if (!regex_user_id_filter.test(new_discord_id) || !regex_user_id_filter.test(new_roblox_id)) {
        await interaction.editReply({
            embeds: [identityEmbed([`Invalid id given: Discord \`${new_discord_id}\` or Roblox \`${new_roblox_id}\``], CustomEmbed.Color.Yellow)],
        });

        return;
    }

    const db_user_data_with_new_identity = await prisma.user.findFirst({
        where: {
            OR: [
                { discordId: new_discord_id },
                { robloxId: new_roblox_id },
            ],
        },
        select: identity_select,
    });

    if (db_user_data_with_new_identity) {
        await interaction.editReply({
            embeds: [
                identityEmbed([
                    'Specified new identity is already in the database.',
                    '',
                    ...jsonBlock('Identity', db_user_data_with_new_identity),
                ], CustomEmbed.Color.Red),
            ],
        });

        return;
    }

    let db_new_user_data: { discordId: string, robloxId: string };
    try {
        db_new_user_data = await prisma.user.create({
            data: {
                discordId: new_discord_id,
                robloxId: new_roblox_id,
            },
            select: identity_select,
        });
    } catch (error) {
        await editReplyWithDatabaseError(interaction, error);

        return;
    }

    await finishIdentityChange(interaction, {
        reply: 'Successfully added the user\'s identity.',
        log: 'added an identity to the database.',
        details: jsonBlock('Added Identity', db_new_user_data),
        reason,
    });
}

/* ------------------------------- Definition ------------------------------- */

const reason_option: Discord.ApplicationCommandStringOptionData = {
    name: 'reason',
    type: Discord.ApplicationCommandOptionType.String,
    description: 'Why is this needed?',
    minLength: 1,
    maxLength: 1024,
    required: true,
};

export default new CustomInteraction({
    identifier: 'manage_user_identity',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Used by staff to manage user identity.',
        options: [
            {
                name: 'change',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                description: 'Change the Discord or Roblox id of a user.',
                options: [
                    {
                        name: 'current_id_type',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'The identity type to find the user with.',
                        choices: identity_type_choices,
                        required: true,
                    }, {
                        name: 'current_id',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'The identity id to find the user with.',
                        required: true,
                    }, {
                        name: 'new_id_type',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'The identity type to change.',
                        choices: identity_type_choices,
                        required: true,
                    }, {
                        name: 'new_id',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'The identity id to set.',
                        required: true,
                    },
                    reason_option,
                ],
            }, {
                name: 'add',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                description: 'Add a new user to the database (only for management and above).',
                options: [
                    {
                        name: 'new_roblox_id',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'Roblox ID for new user.',
                        required: true,
                    }, {
                        name: 'new_discord_id',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'Discord ID for new user.',
                        required: true,
                    },
                    reason_option,
                ],
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.CustomerService,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;

        await interaction.deferReply({ flags: ['Ephemeral'] });

        const subcommand_name = interaction.options.getSubcommand(true);

        /* ensure the user running this command is authorized to do so */
        const staff_member_is_permitted = (
            interaction.member.roles.cache.has(config.support_staff_database_role_id) &&
            (subcommand_name !== 'add' || fetchPermissions(interaction.member) >= PermissionLevel.CompanyManagement)
        );
        if (!staff_member_is_permitted) {
            await interaction.editReply({
                embeds: [identityEmbed(['You aren\'t allowed to use this command!'], CustomEmbed.Color.Violet)],
            });

            return;
        }

        switch (subcommand_name) {
            case 'change': {
                await changeSubcommand(interaction);

                break;
            }

            case 'add': {
                await addSubcommand(interaction);

                break;
            }

            default: {
                throw new Error(`Unknown subcommand name: ${subcommand_name}`);
            }
        }
    },
});
