/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { Prisma } from '@/lib/prisma/client.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'
import { ellipseString } from '@/utilities/index.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'

/* -------------------------------- Functions ------------------------------- */

/**
 * Adds a moderation action to the database.
 * @returns undefined when it was added, otherwise the reason why it could not be added
 */
async function addModerationActionToDatabase(
    punished_user: Discord.User,
    staff_user: Discord.User,
    data: Pick<Prisma.PunishmentsUncheckedCreateInput, 'punishmentType' | 'punishmentReason' | 'duration'>,
): Promise<string | undefined> {
    try {
        const [db_punished_user, db_staff_user] = await Promise.all(
            [punished_user, staff_user].map((user) => prisma.user.findUnique({
                where: {
                    discordId: user.id,
                },
                select: {
                    id: true,
                },
            }))
        );

        /* the database can only store moderation actions between users that it knows */
        if (!db_punished_user) return `${punished_user} never verified their account`;
        if (!db_staff_user) return 'you never verified your own account';

        await prisma.punishments.create({
            data: {
                ...data,
                punishedUserId: db_punished_user.id,
                staffUserId: db_staff_user.id,
            },
        });
    } catch (error) {
        console.trace(error);

        return 'the database had a problem';
    }

    return undefined;
}

/* ------------------------------- Definition ------------------------------- */

/**
 * Saves a moderation action to the database and writes it to the logging channel.
 * The staff member is told when it could not be saved.
 */
export async function recordModerationAction(
    interaction: Discord.ChatInputCommandInteraction<'cached'>,
    { type, user, reason, expires_at }: {
        type: Prisma.PunishmentsUncheckedCreateInput['punishmentType'],
        user: Discord.User,
        reason: string,
        expires_at: Date,
    },
): Promise<void> {
    const problem = await addModerationActionToDatabase(user, interaction.user, {
        punishmentType: type,
        punishmentReason: reason,
        duration: expires_at,
    });

    const was_logged = await sendToLoggingChannel(interaction.client, config.logging_channel_id, CustomEmbed.from({
        color: CustomEmbed.Color.Orange,
        title: `Moderation action: ${type}`,
        fields: [
            {
                name: 'Member',
                value: `${user} (@${user.username}, ${user.id})`,
            }, {
                name: 'Staff',
                value: `${interaction.user} (${interaction.user.id})`,
            }, {
                name: 'Reason',
                value: ellipseString(Discord.escapeMarkdown(reason), 1024),
            },
            ...(problem ? [
                {
                    name: 'Not saved in the moderation history',
                    value: `Because ${problem}.`,
                },
            ] : []),
        ],
    }));

    if (problem) {
        await interaction.followUp({
            flags: ['Ephemeral'],
            content: [
                `This ${type} is not saved in the moderation history, because ${problem}.`,
                was_logged ? `It was written to ${Discord.channelMention(config.logging_channel_id)} instead.` : 'It could not be written to the logging channel either!',
            ].join('\n'),
            allowedMentions: { parse: [] },
        }).catch(console.warn);
    }
}
