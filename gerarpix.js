const Discord = require("discord.js");
const { EmbedBuilder, ButtonBuilder, ActionRowBuilder, AttachmentBuilder, ComponentType } = require('discord.js');
const { createCobEfi, generateQRCode, GenerateToken } = require('../../FunctionsAll/Payments/EfiBank.js');
const { default: MercadoPagoConfig, Payment } = require("mercadopago");
const permissionsInstance = require("../../FunctionsAll/permissionsInstance");
const { QuickDB } = require("quick.db");
const db = new QuickDB();
const uu = db.table('messagepixgerar');

const configureMercadoPago = (accessToken) => {
    return new MercadoPagoConfig({
        accessToken: accessToken
    });
};

module.exports = {
    name: "gerarpix",
    description: '[💰 | Vendas] Gere uma cobrança.',
    type: Discord.ApplicationCommandType.ChatInput,
    options: [{
        name: "valor",
        description: "Valor da cobrança a ser gerada",
        type: Discord.ApplicationCommandOptionType.Number,
        required: true,
    }],

    run: async (client, interaction) => {
        if (!permissionsInstance.get(interaction.user.id)) {
            return interaction.reply({
                content: `❌ Você não possui permissão para usar esse comando.`,
                ephemeral: true
            });
        }

        const valor = interaction.options.getNumber('valor');
        await interaction.reply({ content: `🔄 | Gerando pagamento...`, ephemeral: false });

        try {
            const configGeral = client.db.General.get('ConfigGeral');
            const efiStatus = configGeral.EfiBank?.status;
            const mpStatus = configGeral.MercadoPagoConfig?.PixToggle === 'ON';

            let qrCodeBase64, pixCopiaECola, paymentId;
            const desc = `Cobrança gerada por ${interaction.user.username}`;
            let metodoPagamento = 'Indefinido';

            if (efiStatus) {
                metodoPagamento = 'Efí Bank';
                await GenerateToken(null, null, null, client);
                const cobranca = await createCobEfi(valor, desc, interaction.user.username, client);
                if (!cobranca || !cobranca.loc) {
                    return interaction.editReply({ content: "❌ | Erro ao criar cobrança Efí. Verifique as configurações." });
                }
                const qrCodeData = await generateQRCode(cobranca.loc.id, client);
                qrCodeBase64 = qrCodeData.imagemQrcode.replace('data:image/png;base64,', '');
                pixCopiaECola = qrCodeData.qrcode;
                paymentId = cobranca.txid;

            } else if (mpStatus) {
                metodoPagamento = 'Mercado Pago';
                const payment_data = {
                    transaction_amount: Number(valor),
                    description: desc,
                    payment_method_id: 'pix',
                    payer: { email: `cliente_${interaction.user.id}_${Date.now()}@vendasbot.com` }
                };
                const mercadoPagoClient = configureMercadoPago(configGeral.MercadoPagoConfig.TokenAcessMP);
                const payment = new Payment(mercadoPagoClient);
                const data = await payment.create({ body: payment_data });

                qrCodeBase64 = data.point_of_interaction.transaction_data.qr_code_base64;
                pixCopiaECola = data.point_of_interaction.transaction_data.qr_code;
                paymentId = data.id;
            } else {
                return interaction.editReply({ content: "❌ | Nenhum método de pagamento automático (Efí ou Mercado Pago) está ativado." });
            }

            const buffer = Buffer.from(qrCodeBase64, "base64");
            const attachment = new AttachmentBuilder(buffer, { name: "payment.png" });

            const embed = new EmbedBuilder()
                .setColor(configGeral.ColorEmbed || '#2f3136')
                .setTitle(`Cobrança de ${Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`)
                .setAuthor({ name: `Gerado por: ${interaction.user.username}`, iconURL: interaction.user.displayAvatarURL() })
                .addFields({ name: `Código Copia e Cola`, value: `\`\`\`${pixCopiaECola}\`\`\`` })
                .setImage(`attachment://payment.png`)
                .setFooter({ text: `Método: ${metodoPagamento} | ID: ${paymentId}` })
                .setTimestamp();
                
            const row = new ActionRowBuilder()
                .addComponents(
                    new ButtonBuilder()
                    .setCustomId("gerarpix_copiar")
                    .setLabel('Copiar Código')
                    .setEmoji('📋')
                    .setStyle(2)
                );
            
            const msg = await interaction.editReply({ content: '', embeds: [embed], components: [row], files: [attachment] });

            const collector = msg.createMessageComponentCollector({
                componentType: ComponentType.Button,
                time: 15 * 60 * 1000
            });

            collector.on('collect', async i => {
                if (i.user.id !== interaction.user.id) {
                    return i.reply({ content: '❌ Apenas quem gerou a cobrança pode interagir com este botão.', ephemeral: true });
                }

                if (i.customId === 'gerarpix_copiar') {
                    await i.reply({
                        content: pixCopiaECola,
                        ephemeral: true
                    });
                }
            });

        } catch (error) {
            console.error("Erro em /gerarpix:", error.response ? error.response.data : error);
            interaction.editReply({ content: `❌ Ocorreu um erro ao gerar o pagamento.` }).catch(()=>{});
        }
    }
};