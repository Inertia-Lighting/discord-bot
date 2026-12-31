/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------- Definition ------------------------------- */

const config = {
    guild_id: '601889649601806336',
    staff_guild_id: '1137873524208439326',
    roblox_group_id: '5600153',

    // Bot Channels
    // the three suggestion channels come from the environment, so a test server can use its own
    suggestions_intake_channel_id: `${process.env.BOT_SUGGESTIONS_INTAKE_CHANNEL_ID ?? ''}`, // the channel that holds the "Make a suggestion" button
    suggestions_forum_channel_id: `${process.env.BOT_SUGGESTIONS_FORUM_CHANNEL_ID ?? ''}`, // the forum where the bot posts one post per suggestion topic
    suggestions_top_contenders_channel_id: `${process.env.BOT_SUGGESTIONS_TOP_CONTENDERS_CHANNEL_ID ?? ''}`, // where a topic is announced once it has enough upvotes; leave empty to turn this off
    suggestions_top_contender_upvotes: 30, // a single suggestion in the old channels got 13 upvotes on average, and 1 in 20 got more than 30
    support_information_channel_id: '814197612491833354',
    support_tickets_category_id: '805191315947913236',
    support_tickets_transcripts_channel_id: '806602125610057729',
    support_tickets_reminder_channel_id: `${process.env.BOT_SUPPORT_TICKETS_SLA_CHANNEL_ID ?? ''}`, // where staff are reminded of tickets that wait too long; leave empty to turn this off
    logging_channel_id: '602338824042971157',
    logging_user_retention_channel_id: '601890026095247381',
    logging_products_manager_channel_id: '990664646266601523',
    logging_identity_manager_channel_id: '1135380929532133426',
    info_channel_id: '737156807910359091',
    news_channel_id: '854442081899642950',
    general_channel_id: '601890659439476766',
    giveaways_channel_id: '1046125336041103370', // where giveaways are announced, unless staff choose another channel

    // Support Portal
    support_portal_url: `${process.env.BOT_SUPPORT_PORTAL_URL ?? ''}`.replace(/\/+$/, ''), // the website, customers get a link to their ticket there; leave empty to turn the reply messages off
    support_portal_webhook_secret_file: `${process.env.BOT_SUPPORT_PORTAL_WEBHOOK_SECRET_FILE ?? ''}`, // a file with the secret that the support portal signs its messages to the bot with; leave empty to turn the reply messages off
    support_portal_webhook_port: Number(process.env.BOT_SUPPORT_PORTAL_WEBHOOK_PORT ?? 8185),

    // Bot Staff Roles
    staff_role_id: { id: '789342326978772992', access_level: PermissionLevel.Staff },
    customer_service_role_id: { id: '1111047755746521253', access_level: PermissionLevel.CustomerService },
    developer_role_id: { id: '601890527276957726', access_level: PermissionLevel.Dev },
    moderator_role_id: { id: '601891791624470557', access_level: PermissionLevel.Moderators },
    supervisors_role_id: { id: '1588035074123759776', access_level: PermissionLevel.Supervisors },
    company_management_role_id: { id: '875543659624407100', access_level: PermissionLevel.CompanyManagement },
    co_owner_role_id: { id: '1104859830516191315', access_level: PermissionLevel.CompanyManagement },
    owner_role_id: { id: '875795422852026379', access_level: PermissionLevel.CompanyManagement },

    // Bot Support Staff Roles
    support_staff_database_role_id: '807385028568154113',
    support_staff_product_purchases_role_id: '809151858253103186',
    support_staff_product_issues_role_id: '807385031051575306',
    support_staff_partnership_requests_role_id: '807385032754462761',
    support_staff_other_role_id: '809151496490057728',

    // Bot Product Roles
    staff_products_role_id: '1117587221327908964',
    subscriptions_tier_1_role_id: '1044113688187129978',
    partners_role_id: '641609935326543892',
};

export const staff_roles: StaffRole[] = [
    config.staff_role_id,
    config.customer_service_role_id,
    config.developer_role_id,
    config.moderator_role_id,
    config.supervisors_role_id,
    config.company_management_role_id,
    config.co_owner_role_id,
    config.owner_role_id,
]

export default config;
