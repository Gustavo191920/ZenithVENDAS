const { EmbedBuilder, ActionRowBuilder, ButtonBuilder } = require("discord.js");
const axios = require('axios');
const { QuickDB } = require("quick.db");
const imaps = require('imap-simple');
const { simpleParser } = require('mailparser');
const db = new QuickDB();
const { atualizarmessageprodutosone } = require("./Createproduto.js");
const https = require('https');
const fs = require('fs');
const path = require('path');
const { GenerateToken } = require("./Payments/EfiBank.js");
const { getPaymentStatus: getNowPaymentsStatus } = require("./Payments/NowPayments.js");
const { getPaymentStatus: getPushinPayStatus } = require("./Payments/PushinPay.js");


async function EntregarProdutos(client, idDaCompra, metodo) {
    const statusInfo = client.db.StatusCompras.get(idDaCompra);
    if (!statusInfo) return console.log(`[Entrega] Status de compra para ${idDaCompra} não encontrado.`);
    if (statusInfo.Status !== "Aprovado") return;

    await client.db.StatusCompras.set(`${idDaCompra}.Status`, 'Entregue');
    const { GuildServerID, user, ID: idCarrinho } = statusInfo;

    const carrinhoInfo = client.db.Carrinho.get(idCarrinho);
    if (!carrinhoInfo) return console.log(`[Entrega] Informações do carrinho ${idCarrinho} não encontradas.`);

    const channel = await client.channels.fetch(carrinhoInfo.ChannelID).catch(() => null);

    let produtosFormatados = '', produtosParaDM = '', valorTotal = 0;
    let quantidadeTotalDeProdutos = 0; // <-- ADICIONADO: Variável para somar a quantidade de produtos.

    for (const produtoInfo of carrinhoInfo.produtos) {
        const produtoId = Object.keys(produtoInfo)[0];
        const { name, qtd, price } = produtoInfo[produtoId];
        let estoque = client.db.produtos.get(`${produtoId}.settings.estoque`) || [];
        let entregues = estoque.splice(0, qtd);

        if (entregues.length > 0) {
            produtosParaDM += entregues.join("\n") + "\n";
        }

        produtosFormatados += `\`${qtd}x\` - **${name}**\n`;
        valorTotal += price * qtd;
        quantidadeTotalDeProdutos += qtd; // <-- ADICIONADO: Soma a quantidade de cada produto ao total.
        
        await client.db.produtos.set(`${produtoId}.settings.estoque`, estoque);

        try {
            await atualizarmessageprodutosone(null, client, produtoId);
        } catch (e) {
            console.error(`[Atualização de Embed] Falha ao atualizar o produto ${produtoId}:`, e);
        }
    }

    // --- INÍCIO DA CORREÇÃO PARA RANK E PERFIL --- //
    client.db.usuariosinfo.add(`${user}.gastos`, valorTotal);
    client.db.usuariosinfo.add(`${user}.qtdprodutos`, quantidadeTotalDeProdutos);
    client.db.usuariosinfo.set(`${user}.ultimacompra`, Date.now());
    // --- FIM DA CORREÇÃO --- //

    await client.db.StatusCompras.set(`${idDaCompra}.produtosEntregues`, produtosParaDM.trim());

    const member = await client.guilds.cache.get(GuildServerID)?.members.fetch(user).catch(() => null);
    if (!member) return;

    const embedDM = new EmbedBuilder()
        .setColor("Green")
        .setTitle("✅ Confirmação de Compra")
        .setAuthor({ name: member.guild.name, iconURL: member.guild.iconURL() })
        .setDescription(`Olá **${member.user.username}**, seu pagamento foi aprovado! Agradecemos por sua preferência.`)
        .addFields(
            { name: '👤 Usuário', value: `${member}`, inline: true },
            { name: '🛒 ID da Compra', value: `\`${idDaCompra}\``, inline: true },
            { name: '📦 Seus Produtos', value: `>>> ${produtosParaDM.trim()}` },
            { name: 'ℹ️ Suporte', value: `Precisa de ajuda ou tem alguma dúvida? Entre em contato no nosso servidor!` }
        )
        .setTimestamp()
        .setFooter({ text: `${member.guild.name} - Agradecemos a sua compra!` });

    const rowDM = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`copiar_produto_${idDaCompra}`)
            .setLabel('Copiar Produtos')
            .setStyle(2)
            .setEmoji('📋')
    );

    await member.send({ embeds: [embedDM], components: [rowDM] }).catch(async () => {
        if (channel) await channel.send("❌ | Não foi possível enviar os produtos na sua DM. Por favor, abra suas mensagens diretas.");
    });

    if (channel) {
        try {
            const messages = await channel.messages.fetch({ limit: 100 });
            if (messages.size > 0) await channel.bulkDelete(messages);
        } catch (e) { }

        const embedEntrega = new EmbedBuilder()
            .setColor("Green")
            .setTitle("✅ Pagamento Aprovado e Entregue!")
            .setDescription(`Obrigado, ${member}! Seus produtos foram enviados para suas mensagens diretas (DM).\n\nEste canal será excluído em **60 segundos**.`)
            .setTimestamp();

        await channel.send({ content: `${member}`, embeds: [embedEntrega] });

        setTimeout(() => {
            channel.delete().catch(() => console.log("Canal já foi deletado."));
        }, 60000);
    }

    const channelLogPublica = client.channels.cache.get(client.db.General.get(`ConfigGeral.ChannelsConfig.ChannelLogPublica`));
    if (channelLogPublica) {
        const embedLogPublico = new EmbedBuilder()
            .setColor("Green")
            .setTitle(`✅ Venda Aprovada (${metodo})`)
            .addFields(
                { name: "Cliente", value: `${member} (\`${member.id}\`)` },
                { name: "Produtos", value: produtosFormatados, inline: true },
                { name: "Valor", value: `R$ ${valorTotal.toFixed(2)}`, inline: true },
                { name: "ID da Compra", value: `\`${idDaCompra}\`` }
            )
            .setTimestamp();
        await channelLogPublica.send({ embeds: [embedLogPublico] });
    }

    const channelLogAdm = client.channels.cache.get(client.db.General.get(`ConfigGeral.ChannelsConfig.ChannelLogAdm`));
    if (channelLogAdm) {
        const embedLogPrivado = new EmbedBuilder()
            .setColor("Blue")
            .setTitle("📦 Pedido Entregue (Log Detalhada)")
            .setDescription(`Abaixo estão os produtos exatos que foram entregues do estoque.`)
            .addFields(
                { name: "👤 Cliente", value: `${member} (\`${member.id}\`)` },
                { name: "📝 Produtos Entregues do Estoque", value: `\`\`\`${produtosParaDM.trim() || "Nenhum produto de estoque foi entregue."}\`\`\`` },
                { name: "🆔 ID da Compra", value: `\`${idDaCompra}\`` },
                { name: "💳 Método de Pagamento", value: `\`${metodo}\`` }
            )
            .setTimestamp()
            .setFooter({ text: `Servidor: ${member.guild.name}` });

        await channelLogAdm.send({ embeds: [embedLogPrivado] });
    }

    await client.db.Carrinho.delete(idCarrinho);
}


async function verificarPagamentoIMAP(client) {
    const nubankConfig = client.db.General.get('ConfigGeral.Nubank');
    if (!nubankConfig || !nubankConfig.status || !nubankConfig.email || !nubankConfig.senha) return;

    const config = { imap: { user: nubankConfig.email, password: nubankConfig.senha, host: 'imap.gmail.com', port: 993, tls: true, authTimeout: 25000, tlsOptions: { rejectUnauthorized: false } } };

    let connection;
    try {
        connection = await imaps.connect(config);
        await connection.openBox('INBOX');

        const searchCriteria = ['UNSEEN', ['FROM', nubankConfig.typebank === 'picpay' ? 'no-reply@picpay.com' : 'todomundo@nubank.com.br']];
        const messages = await connection.search(searchCriteria, { bodies: [''], attributes: true });

        if (messages.length === 0) { await connection.end(); return; }

        const pagamentosPendentes = client.db.Pagamentos.all().filter(p => p.data.Type === 'nubank').sort((a, b) => a.data.dateCreated - b.data.dateCreated);
        if (pagamentosPendentes.length === 0) { await connection.end(); return; }

        for (const item of messages) {
            const emailBody = item.parts.find(part => part.which === '').body;
            const parsed = await simpleParser(emailBody);
            const cleanText = parsed.text?.replace(/\s+/g, ' ') || '';
            const emailTimestamp = new Date(item.attributes.date).getTime();

            const patterns = {
                picpay: { value: /Valor recebido R\$ ([\d.,]+)/ },
                nubank: { value: /R\$ ([\d.,]+)/ }
            };
            const pattern = patterns[nubankConfig.typebank];
            const valueMatch = cleanText.match(pattern.value);

            if (valueMatch) {
                const valorEmail = parseFloat(valueMatch[1].replace(/\./g, '').replace(',', '.')).toFixed(2);
                const pagamentoPendente = pagamentosPendentes.find(p => Number(p.data.price).toFixed(2) === valorEmail && emailTimestamp > p.data.dateCreated);

                if (pagamentoPendente) {
                    const idCompra = pagamentoPendente.data.BodyCompra;
                    const metodo = `IMAP (${nubankConfig.typebank})`;

                    await client.db.StatusCompras.set(`${idCompra}.Status`, 'Aprovado');
                    await client.db.StatusCompras.set(`${idCompra}.IdCompra`, idCompra);
                    await client.db.StatusCompras.set(`${idCompra}.Metodo`, metodo);

                    await client.db.Pagamentos.delete(pagamentoPendente.ID);
                    await EntregarProdutos(client, idCompra, metodo);

                    pagamentosPendentes.splice(pagamentosPendentes.indexOf(pagamentoPendente), 1);
                }
            }
        }

        await connection.end();
    } catch (err) {
        if (connection) await connection.end();
    }
}

async function verificarPagamentoEfi(client) {
    const efiConfig = client.db.General.get('ConfigGeral.EfiBank');
    if (!efiConfig || !efiConfig.status || !efiConfig.Licenses) return;

    const pagamentosPendentes = await client.db.StatusCompras.filter(p => p.data.Status === 'Pendente' && p.data.type === 'efibank');
    if (pagamentosPendentes.length === 0) return;

    try {
        const token = await GenerateToken(null, null, null, client);
        if (!token) {
            console.log('[EFI Verificação] Não foi possível gerar o token de acesso.');
            return;
        }

        const certificadoPath = path.join(`./DataBaseJson/${client.db.General.get('ConfigGeral.EfiBank.Licenses.certificado')}`);
        const certificado = fs.readFileSync(certificadoPath);
        const agent = new https.Agent({ pfx: certificado, passphrase: '' });

        for (const pending of pagamentosPendentes) {
            const txid = pending.ID;

            try {
                const response = await axios.get(`https://pix.api.efipay.com.br/v2/cob/${txid}`, {
                    headers: { 'Authorization': `Bearer ${token}` },
                    httpsAgent: agent
                });

                if (response.data && response.data.status === 'CONCLUIDA') {
                    console.log(`[EFI Aprovado] Pagamento ${txid} foi aprovado!`);

                    await client.db.StatusCompras.set(`${txid}.Status`, 'Aprovado');
                    await client.db.StatusCompras.set(`${txid}.Metodo`, 'Efí Bank');

                    await EntregarProdutos(client, txid, 'Efí Bank');

                    const carrinhoId = pending.data.ID;
                    await client.db.Pagamentos.delete(carrinhoId);
                }
            } catch (error) {
                if (error.response && error.response.status === 404) {
                    console.log(`[EFI Verificação] Cobrança ${txid} não encontrada. Removendo do banco de dados.`);
                    await client.db.StatusCompras.delete(txid);
                } else {
                    console.error(`[EFI Verificação] Erro ao verificar cobrança ${txid}:`, error.message);
                }
            }
        }
    } catch (e) {
        console.error('[EFI Verificação] Erro geral ao verificar pagamentos Efí:', e.message);
    }
}

async function verificarPagamentoNowPayments(client) {
    const apiKey = client.db.General.get('ConfigGeral.NowPayments.apiKey');
    if (!apiKey) return;

    const pagamentosPendentes = await client.db.StatusCompras.filter(p =>
        p.data.Status === 'Pendente' && p.data.type === 'nowpayments'
    );

    if (pagamentosPendentes.length === 0) return;

    for (const pending of pagamentosPendentes) {
        const idDaCompra = pending.ID;
        const paymentId = pending.data.paymentId;

        if (!paymentId) continue;

        try {
            const status = await getNowPaymentsStatus(client, paymentId);

            if (status === 'finished') {
                console.log(`[NOWPayments Aprovado] Pagamento ${paymentId} foi aprovado!`);

                await client.db.StatusCompras.set(`${idDaCompra}.Status`, 'Aprovado');
                await client.db.StatusCompras.set(`${idDaCompra}.Metodo`, 'Criptomoeda');

                await EntregarProdutos(client, idDaCompra, 'Criptomoeda');

                const carrinhoId = pending.data.ID;
                await client.db.Pagamentos.delete(carrinhoId);
            } else if (['expired', 'failed', 'refunded'].includes(status)) {
                console.log(`[NOWPayments] Pagamento ${paymentId} expirou ou falhou. Removendo.`);
                await client.db.StatusCompras.delete(idDaCompra);
            }
        } catch (error) {
            console.error(`[NOWPayments Verificação] Erro ao verificar pagamento ${paymentId}:`, error.message);
        }
    }
}

async function verificarPagamentoPushinPay(client) {
    const pushinPayConfig = client.db.General.get('ConfigGeral.PushinPay');
    if (!pushinPayConfig || !pushinPayConfig.status || !pushinPayConfig.token) {
        return;
    }

    console.log('[PushinPay Debug] Iniciando verificação de pagamentos pendentes...');

    const pagamentosPendentes = await client.db.StatusCompras.filter(p =>
        p.data.Status === 'Pendente' && p.data.type === 'pushinpay'
    );

    if (pagamentosPendentes.length === 0) {
        console.log('[PushinPay Debug] Nenhum pagamento pendente encontrado.');
        return;
    }

    console.log(`[PushinPay Debug] Encontrado(s) ${pagamentosPendentes.length} pagamento(s) pendente(s).`);

    for (const pending of pagamentosPendentes) {
        const idDaCompra = pending.ID;
        console.log(`[PushinPay Debug] Verificando ID: ${idDaCompra}`);

        try {
            const status = await getPushinPayStatus(client, idDaCompra);
            console.log(`[PushinPay Debug] Status recebido da API para ${idDaCompra}: ${status}`);

            if (status && status.toUpperCase() === 'PAID') {
                console.log(`[PushinPay Debug] APROVADO! Iniciando entrega para ${idDaCompra}.`);

                await client.db.StatusCompras.set(`${idDaCompra}.Status`, 'Aprovado');
                await client.db.StatusCompras.set(`${idDaCompra}.Metodo`, 'PushinPay');

                await EntregarProdutos(client, idDaCompra, 'PushinPay');

                const carrinhoId = pending.data.ID;
                await client.db.Pagamentos.delete(carrinhoId);
                console.log(`[PushinPay Debug] Entrega concluída e pagamento ${idDaCompra} finalizado.`);

            } else {
                console.log(`[PushinPay Debug] Pagamento ${idDaCompra} ainda não foi aprovado (Status: ${status}).`);
            }
        } catch (error) {
            console.error(`[PushinPay Debug] Erro ao verificar pagamento ${idDaCompra}:`, error.message);
        }
    }
}


async function verificarpagamento(client) {
    await verificarPagamentoIMAP(client).catch(() => { });
    await verificarPagamentoEfi(client).catch((err) => { console.error("Erro ao verificar Efí:", err) });
    await verificarPagamentoNowPayments(client).catch((err) => { console.error("Erro ao verificar NOWPayments:", err) });
    await verificarPagamentoPushinPay(client).catch((err) => { console.error("Erro ao verificar PushinPay:", err) });

    const accessToken = client.db.General.get('ConfigGeral.MercadoPagoConfig.TokenAcessMP');
    if (!accessToken) return;

    const pagamentosPendentes = await client.db.StatusCompras.filter(p => p.data.Status === 'Pendente' && p.data.type === 'pix');

    for (const pending of pagamentosPendentes) {
        const paymentId = pending.ID;

        try {
            const response = await axios.get(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
                headers: {
                    'Authorization': `Bearer ${accessToken}`
                }
            });

            if (response.data && response.data.status === 'approved') {
                console.log(`[MP Aprovado] Pagamento ${paymentId} foi aprovado!`);

                await client.db.StatusCompras.set(`${paymentId}.Status`, 'Aprovado');
                await client.db.StatusCompras.set(`${paymentId}.Metodo`, 'Mercado Pago');

                await EntregarProdutos(client, paymentId, 'Mercado Pago');

                const carrinhoId = pending.data.ID;
                await client.db.Pagamentos.delete(carrinhoId);
            }
        } catch (error) {
            if (error.response && error.response.status === 404) {
                console.log(`[MP Verificação] Pagamento ${paymentId} não encontrado na API. Removendo do banco de dados.`);
                await client.db.StatusCompras.delete(paymentId);
            } else {
                console.error(`[MP Verificação] Erro ao verificar pagamento ${paymentId}:`, error.message);
            }
        }
    }
}

module.exports = {
    EntregarProdutos,
    verificarpagamento,
    verificarPagamentoIMAP,
};