const { SlashCommandBuilder } = require('@discordjs/builders');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ComponentType, ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder, ApplicationCommandType } = require('discord.js');
const { default: MercadoPagoConfig, Payment } = require("mercadopago");
const axios = require('axios');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');


const configureMercadoPago = (accessToken) => new MercadoPagoConfig({ accessToken });

async function ChecarPagamentoSaldoMP(paymentId, interaction, saldoComBonus, client) {
    const accessToken = client.db.General.get('ConfigGeral.MercadoPagoConfig.TokenAcessMP');
    if (!accessToken) return;

    const interval = setInterval(async () => {
        try {
            const response = await axios.get(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
                headers: { 'Authorization': `Bearer ${accessToken}` }
            });

            if (response.data.status === 'approved') {
                clearInterval(interval);
                
                const saldoAnterior = client.db.PagamentosSaldos.get(`${interaction.user.id}.SaldoAccount`) || 0;
                const novoSaldo = Number(saldoAnterior) + Number(saldoComBonus);
                client.db.PagamentosSaldos.set(`${interaction.user.id}.SaldoAccount`, novoSaldo);

                const successEmbed = new EmbedBuilder().setColor('Green').setTitle('✅ Pagamento Aprovado!').setDescription(`Seu saldo foi atualizado com sucesso.`).setTimestamp();
                await interaction.followUp({ embeds: [successEmbed], ephemeral: true }).catch(()=>{});
            }
        } catch (error) {
            if (error.response && error.response.status !== 404) {
                console.error("Erro ao checar MP:", error.response.data);
                clearInterval(interval);
            }
        }
    }, 10000); 
    setTimeout(() => clearInterval(interval), 15 * 60 * 1000);
}

async function ChecarPagamentoSaldoEfi(txid, interaction, saldoComBonus, client) {
    try {
        const efiConfig = client.db.General.get('ConfigGeral.EfiBank');
        const token = await require('../../FunctionsAll/Payments/EfiBank.js').GenerateToken(null, null, null, client);
        if (!token) throw new Error("Falha ao gerar token Efí.");

        const certificadoPath = path.join(process.cwd(), 'DataBaseJson', efiConfig.Licenses.certificado);
        const certificado = require('fs').readFileSync(certificadoPath);
        const agent = new https.Agent({ pfx: certificado, passphrase: '' });

        const interval = setInterval(async () => {
            try {
                const response = await axios.get(`https://pix.api.efipay.com.br/v2/cob/${txid}`, {
                    headers: { 'Authorization': `Bearer ${token}` },
                    httpsAgent: agent
                });

                if (response.data.status === 'CONCLUIDA') {
                    clearInterval(interval);
                    const saldoAnterior = client.db.PagamentosSaldos.get(`${interaction.user.id}.SaldoAccount`) || 0;
                    const novoSaldo = Number(saldoAnterior) + Number(saldoComBonus);
                    client.db.PagamentosSaldos.set(`${interaction.user.id}.SaldoAccount`, novoSaldo);

                    const successEmbed = new EmbedBuilder().setColor('Green').setTitle('✅ Pagamento Aprovado!').setDescription(`Seu saldo foi atualizado com sucesso.`).setTimestamp();
                    await interaction.followUp({ embeds: [successEmbed], ephemeral: true }).catch(()=>{});
                }
            } catch (err) {
                 if (err.response && err.response.status !== 404) clearInterval(interval);
            }
        }, 10000);
         setTimeout(() => clearInterval(interval), 15 * 60 * 1000);
    } catch (e) {
        console.error("Erro na configuração da checagem Efí:", e);
    }
}



module.exports = {
    name: 'painel-saldo',
    description: 'Cria o painel interativo para adicionar saldo.',
    type: ApplicationCommandType.ChatInput,
    options: [],

    run: async (client, interaction) => {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: `❌ Você não possui permissão para usar este comando.`, ephemeral: true });
        }

        const embed = new EmbedBuilder()
            .setColor('#5865F2')
            .setTitle('💰 Central de Saldo')
            .setDescription('Clique no botão abaixo para adicionar fundos à sua conta e aproveitar todos os produtos da nossa loja.\n\n> O saldo é creditado automaticamente após a confirmação do pagamento.')
            .setFooter({ text: `${interaction.guild.name}`, iconURL: interaction.guild.iconURL() });

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('saldo_iniciar_adicao')
                .setLabel('Adicionar Saldo')
                .setEmoji('➕')
                .setStyle(ButtonStyle.Success)
        );

        const panelMessage = await interaction.channel.send({ embeds: [embed], components: [row] });
        await interaction.reply({ content: '✅ Painel de saldo criado com sucesso!', ephemeral: true });

        const collector = panelMessage.createMessageComponentCollector({ componentType: ComponentType.Button });

        collector.on('collect', async i => {
            if (i.customId === 'saldo_iniciar_adicao') {
                const modal = new ModalBuilder()
                    .setCustomId(`saldo_modal_valor_${i.id}`)
                    .setTitle('Adicionar Saldo à Conta');
                const valorInput = new TextInputBuilder()
                    .setCustomId('saldo_valor_input')
                    .setLabel("Qual valor você deseja adicionar?")
                    .setStyle(TextInputStyle.Short)
                    .setPlaceholder('Ex: 10.50 (use ponto para centavos)')
                    .setRequired(true);
                modal.addComponents(new ActionRowBuilder().addComponents(valorInput));
                await i.showModal(modal);

                try {
                    const modalInteraction = await i.awaitModalSubmit({
                        filter: mi => mi.customId === `saldo_modal_valor_${i.id}` && mi.user.id === i.user.id,
                        time: 300000
                    });

                    await modalInteraction.reply({ content: '🔄 Processando seu pedido, aguarde...', ephemeral: true });

                    const valor = parseFloat(modalInteraction.fields.getTextInputValue('saldo_valor_input').replace(',', '.'));
                    if (isNaN(valor) || valor <= 0) {
                        return modalInteraction.editReply({ content: '❌ Valor inválido. Por favor, insira um número maior que zero.' });
                    }

                    const configGeral = client.db.General.get('ConfigGeral');
                    const bonus = configGeral.SaldoConfig.Bonus || 0;
                    const saldoComBonus = valor + (valor * bonus / 100);
                    
                    const efiStatus = configGeral.EfiBank?.status;
                    const mpStatus = configGeral.MercadoPagoConfig?.PixToggle === 'ON';
                    
                    let qrCodeBase64, pixCopiaECola;

                    if (efiStatus) {
                        await require('../../FunctionsAll/Payments/EfiBank.js').GenerateToken(null, null, null, client);
                        const cobranca = await require('../../FunctionsAll/Payments/EfiBank.js').createCobEfi(valor, `Adicionar Saldo`, i.user.username, client);
                        if (!cobranca || !cobranca.loc) throw new Error("Falha ao criar cobrança Efí.");
                        
                        const qrCodeData = await require('../../FunctionsAll/Payments/EfiBank.js').generateQRCode(cobranca.loc.id, client);
                        qrCodeBase64 = qrCodeData.imagemQrcode.replace('data:image/png;base64,', '');
                        pixCopiaECola = qrCodeData.qrcode;

                        ChecarPagamentoSaldoEfi(cobranca.txid, modalInteraction, saldoComBonus, client);

                    } else if (mpStatus) {
                        const payment_data = { transaction_amount: valor, description: `Adicionar Saldo - ${i.user.username}`, payment_method_id: 'pix', payer: { email: `cliente_${i.user.id}_${Date.now()}@vendasbot.com` } };
                        const mercadoPagoClient = configureMercadoPago(configGeral.MercadoPagoConfig.TokenAcessMP);
                        const payment = new Payment(mercadoPagoClient);
                        const data = await payment.create({ body: payment_data });
                        
                        qrCodeBase64 = data.point_of_interaction.transaction_data.qr_code_base64;
                        pixCopiaECola = data.point_of_interaction.transaction_data.qr_code;

                        ChecarPagamentoSaldoMP(data.id, modalInteraction, saldoComBonus, client);
                    } else {
                        return modalInteraction.editReply({ content: '❌ Nenhum método de pagamento automático está configurado.' });
                    }
                    
                    const buffer = Buffer.from(qrCodeBase64, "base64");
                    const attachment = new AttachmentBuilder(buffer, { name: "payment.png" });
                    const paymentEmbed = new EmbedBuilder()
                        .setColor("#5865F2")
                        .setTitle("Pague para Adicionar Saldo")
                        .setDescription(`Use o QR Code no seu aplicativo de banco ou o código abaixo para realizar o pagamento.`)
                        .addFields({ name: 'Código PIX Copia e Cola', value: `\`\`\`${pixCopiaECola}\`\`\`` })
                        .setImage('attachment://payment.png')
                        .setFooter({ text: 'Após o pagamento, seu saldo será creditado automaticamente.' });

                    await modalInteraction.editReply({ embeds: [paymentEmbed], files: [attachment], components: [] });

                } catch (err) {
                    if (err.code !== 'InteractionCollectorError') console.error("Erro no fluxo de adição de saldo:", err);
                }
            }
        });
    }
};