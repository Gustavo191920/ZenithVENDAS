const axios = require('axios');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const { v4: uuidv4 } = require('uuid');
const { GenerateToken } = require('./Payments/EfiBank');

async function ChecarPagamentoSaldoMP(paymentId, interaction, valor, saldoComBonus, client) {
    const accessToken = client.db.General.get('ConfigGeral.MercadoPagoConfig.TokenAcessMP');
    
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

                const successEmbed = new EmbedBuilder()
                    .setColor('Green')
                    .setTitle('✅ Pagamento Aprovado!')
                    .setDescription(`Seu saldo foi atualizado com sucesso.`)
                    .addFields(
                        { name: 'Saldo Anterior', value: `R$ ${Number(saldoAnterior).toFixed(2)}`, inline: true },
                        { name: 'Valor Adicionado', value: `+ R$ ${Number(saldoComBonus).toFixed(2)}`, inline: true },
                        { name: 'Saldo Atual', value: `R$ ${Number(novoSaldo).toFixed(2)}`, inline: true }
                    );
                await interaction.followUp({ embeds: [successEmbed], ephemeral: true });
            }
        } catch (error) {
            if (error.response && error.response.status !== 404) {
                clearInterval(interval);
            }
        }
    }, 10000);

    setTimeout(() => clearInterval(interval), 15 * 60 * 1000);
}

async function ChecarPagamentoSaldoEfi(txid, interaction, valor, saldoComBonus, client) {
    const token = await GenerateToken(null, null, null, client);
    if (!token) return;

    const certificadoPath = path.join(process.cwd(), 'DataBaseJson', client.db.General.get('ConfigGeral.EfiBank.Licenses.certificado'));
    const certificado = fs.readFileSync(certificadoPath);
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

                const successEmbed = new EmbedBuilder()
                    .setColor('Green')
                    .setTitle('✅ Pagamento Aprovado!')
                    .setDescription(`Seu saldo foi atualizado com sucesso.`)
                    .addFields(
                        { name: 'Saldo Anterior', value: `R$ ${Number(saldoAnterior).toFixed(2)}`, inline: true },
                        { name: 'Valor Adicionado', value: `+ R$ ${Number(saldoComBonus).toFixed(2)}`, inline: true },
                        { name: 'Saldo Atual', value: `R$ ${Number(novoSaldo).toFixed(2)}`, inline: true }
                    );
                await interaction.followUp({ embeds: [successEmbed], ephemeral: true });
            }
        } catch (error) {
             if (error.response && error.response.status !== 404) {
                clearInterval(interval);
            }
        }
    }, 10000);

    setTimeout(() => clearInterval(interval), 15 * 60 * 1000);
}

module.exports = { ChecarPagamentoSaldoMP, ChecarPagamentoSaldoEfi };