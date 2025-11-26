const Discord = require("discord.js");
const { ButtonBuilder, EmbedBuilder, ActionRowBuilder, AttachmentBuilder } = require('discord.js');
const { ChecarPagamentoAdicionarsaldo } = require("../../FunctionsAll/Saldo");
const { createCobEfi, generateQRCode } = require('../../FunctionsAll/Payments/EfiBank.js');
const { ChecarPagamentoEfi } = require('../../FunctionsAll/ChecarPagamentos.js'); // ✅ Importa a nova função
const { default: MercadoPagoConfig, Payment } = require("mercadopago");

const configureMercadoPago = (accessToken) => {
    return new MercadoPagoConfig({ accessToken: accessToken });
};

module.exports = {
    name: "adicionarsaldo",
    description: "[💰|Vendas] Adicionar Saldo Via Pix",
    type: Discord.ApplicationCommandType.ChatInput,
    options: [{ name: "valor", description: "Valor que deseja adicionar.", type: Discord.ApplicationCommandOptionType.Number, required: true, }],
    run: async (client, interaction) => {
        let valor = interaction.options.getNumber('valor');
        await interaction.reply({ content: `🔄 | Processando...`, ephemeral: true });

        if (valor <= 0) return interaction.editReply({ content: `Você precisa adicionar um valor maior que 0.` });

        const configGeral = client.db.General.get('ConfigGeral');
        if (configGeral.SaldoConfig.ValorMinimo > valor) {
            return interaction.editReply({ content: `O valor mínimo para depósito é de ${Number(configGeral.SaldoConfig.ValorMinimo).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`, ephemeral: true });
        }

        const bonus = configGeral.SaldoConfig.Bonus || 0;
        let saldoComBonus = Number(valor) + (Number(valor) * Number(bonus) / 100);

        const efiStatus = configGeral.EfiBank?.status;
        const mpStatus = configGeral.MercadoPagoConfig?.PixToggle === 'ON';
        const nubankStatus = configGeral.Nubank?.status === true;

        try {
            let qrCodeBase64, pixCopiaECola;

            if (efiStatus === true) {
                await require('../../FunctionsAll/Payments/EfiBank.js').GenerateToken(null, null, null, client);
                const desc = `Adicionar Saldo - ${interaction.guild.name} - ${interaction.user.id}`;
                const cobranca = await createCobEfi(valor, desc, interaction.user.username, client);
                if (!cobranca || !cobranca.loc) return interaction.editReply({ content: "❌ | Falha ao gerar cobrança Efí Bank.", ephemeral: true });

                const qrCodeData = await generateQRCode(cobranca.loc.id, client);
                if (!qrCodeData) return interaction.editReply({ content: "❌ | Falha ao gerar QR Code.", ephemeral: true });
                
                qrCodeBase64 = qrCodeData.imagemQrcode.replace('data:image/png;base64,', '');
                pixCopiaECola = qrCodeData.qrcode;
                
                ChecarPagamentoEfi(cobranca.txid, interaction, valor, saldoComBonus, client);

            } else if (mpStatus === true) {
                const payment_data = { transaction_amount: valor, description: `Adicionar Saldo`, payment_method_id: 'pix', payer: { email: `cliente_${interaction.user.id}_${Date.now()}@vendasbot.com` } };
                const mercadoPagoClient = configureMercadoPago(configGeral.MercadoPagoConfig.TokenAcessMP);
                const payment = new Payment(mercadoPagoClient);
                const data = await payment.create({ body: payment_data });
                
                qrCodeBase64 = data.point_of_interaction.transaction_data.qr_code_base64;
                pixCopiaECola = data.point_of_interaction.transaction_data.qr_code;
                
                ChecarPagamentoAdicionarsaldo(data.id, interaction, Number(valor).toFixed(2), Number(saldoComBonus).toFixed(2), client);
            
            } else if (nubankStatus === true) {
            } else {
                return interaction.editReply({ content: "❌ | Nenhum método de pagamento automático está ativado.", ephemeral: true });
            }

            const buffer = Buffer.from(qrCodeBase64, "base64");
            const attachment = new AttachmentBuilder(buffer, { name: "payment.png" });

            const embed = new EmbedBuilder()
                .setAuthor({ name: `${interaction.user.username}`, iconURL: interaction.user.displayAvatarURL() })
                .setColor("#2f3136")
                .setTitle(`Adicionar Saldo`)
                .addFields(
                    { name: `Valor à pagar`, value: `\`${Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}\``, inline: true },
                    { name: `Bônus`, value: `\`${bonus}%\``, inline: true },
                    { name: `Receberá`, value: `\`${Number(saldoComBonus).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}\``, inline: true },
                    { name: `Código copia e cola`, value: `\`\`\`${pixCopiaECola}\`\`\``, inline: false },
                )
                .setFooter({ text: `${interaction.guild.name} - Pagamento expira em breve` })
                .setTimestamp()
                .setImage(`attachment://payment.png`);

            const botao = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('copiarecolar_saldo').setLabel('Copiar Código').setStyle(2).setEmoji('📋'));
            await interaction.editReply({ content: '', embeds: [embed], files: [attachment], components: [botao], ephemeral: true });

        } catch (error) {
            console.error("Erro ao executar /adicionarsaldo:", error.response ? error.response.data : error);
            interaction.editReply({ content: '❌ | Ocorreu um erro inesperado.', ephemeral: true });
        }
    }
};