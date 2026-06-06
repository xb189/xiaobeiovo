import emailUtils from '../utils/email-utils';
import { settingConst } from '../const/entity-const';

const OTP_KEYWORDS = [
        'otp',
        'one-time password',
        'one time password',
        'verification code',
        'verify code',
        'verification number',
        'security code',
        'security number',
        'login code',
        'signin code',
        'sign-in code',
        'authentication code',
        'auth code',
        'auth number',
        'confirmation code',
        'confirm code',
        'activation code',
        'activate code',
        'access code',
        'passcode',
        'pin',
        'pin code',
        '2fa code',
        'mfa code',

        '验证码',
        '驗證碼',
        '認証コード',
        '確認コード',
        '인증번호',
        '인증 코드',
        'kode verifikasi',
        'kode otp',
        'รหัสยืนยัน',
        'รหัสตรวจสอบ',
        'رمز التحقق',
        'كود التحقق',
        'رمز التأكيد',
        'код подтверждения',
        'код проверки',
        'کد تایید'
];

const ADDRESS_HINTS = [
        'street',
        'st.',
        'st ',
        'road',
        'rd.',
        'rd ',
        'avenue',
        'ave.',
        'ave ',
        'blvd',
        'boulevard',
        'lane',
        'ln.',
        'ln ',
        'drive',
        'dr.',
        'dr ',
        'suite',
        'ste.',
        'apt',
        'apartment',
        'po box',
        'p.o. box',
        'postal',
        'zip',
        'kode pos'
];

const aiService = {
        normalizeText(text) {
                return String(text || '')
                        .replace(/\u00a0/g, ' ')
                        .replace(/\s+/g, ' ')
                        .trim();
        },

        isOtpKeywordLine(line) {
                const lower = line.toLowerCase();
                return OTP_KEYWORDS.some(keyword => lower.includes(keyword.toLowerCase()));
        },

        isAddressLikeLine(line) {
                const lower = line.toLowerCase();
                return ADDRESS_HINTS.some(hint => lower.includes(hint));
        },

        extractCandidates(text) {
                const matches = new Set();
                const lines = String(text || '')
                        .split(/\r?\n/)
                        .map(line => line.trim())
                        .filter(Boolean);

                const patterns = [
                        /\b\d{4,8}\b/g,
                        /\b(?=.*\d)[A-Z0-9]{4,8}\b/gi
                ];

                for (const line of lines) {
                        const lower = line.toLowerCase();

                        // Skip obvious address / postal lines unless they also look like OTP text
                        if (this.isAddressLikeLine(line) && !this.isOtpKeywordLine(line)) {
                                continue;
                        }

                        for (const pattern of patterns) {
                                const found = line.match(pattern) || [];
                                for (const token of found) {
                                        const code = token.trim();
                                        if (code.length >= 4 && code.length <= 8 && !/\s/.test(code)) {
                                                matches.add(code);
                                        }
                                }
                        }

                        // Extra guard: if the line has an OTP keyword, keep all candidates from it
                        // Otherwise, a plain number line is only kept if it is not address-like.
                        void lower;
                }

                return [...matches].slice(0, 20);
        },

        extractRelevantText(searchText) {
                const lines = String(searchText || '')
                        .split(/\r?\n/)
                        .map(line => line.trim())
                        .filter(Boolean);

                const relevant = [];

                for (const line of lines) {
                        const hasKeyword = this.isOtpKeywordLine(line);
                        const hasCodeLikeText = /\b\d{4,8}\b/.test(line) || /\b(?=.*\d)[A-Z0-9]{4,8}\b/i.test(line);

                        if (hasKeyword || (hasCodeLikeText && !this.isAddressLikeLine(line))) {
                                relevant.push(line);
                        }
                }

                return relevant.join('\n').slice(0, 4000);
        },

        parseJsonResponse(content) {
                const raw = String(content || '').trim();

                // Remove fenced code blocks if the model adds them.
                const unfenced = raw
                        .replace(/^```(?:json)?\s*/i, '')
                        .replace(/```$/i, '')
                        .trim();

                try {
                        return JSON.parse(unfenced);
                } catch {
                        const match = unfenced.match(/\{[\s\S]*\}/);
                        if (!match) return null;
                        try {
                                return JSON.parse(match[0]);
                        } catch {
                                return null;
                        }
                }
        },

        async extractCode(c, email, options = {}) {
                if (!this.shouldExtractCode(options.aiCode, options.aiCodeFilter, email)) {
                        return '';
                }

                const ai = c.env.ai;

                try {
                        const subject = this.normalizeText(email.subject || '');
                        const fromEmail = this.normalizeText(email.from?.address || '');
                        const fromName = this.normalizeText(email.from?.name || '');

                        const text = emailUtils.formatText(email.text || '');
                        const htmlText = emailUtils.htmlToText(email.html || '');
                        const body = this.normalizeText(htmlText || text).slice(0, 6000);

                        if (!subject && !body) {
                                return '';
                        }

                        const searchText = `${subject}\n${body}`;
                        const relevantText = this.extractRelevantText(searchText);
                        const candidates = this.extractCandidates(relevantText.length ? relevantText : searchText);

                        const lowerText = searchText.toLowerCase();
                        const hasOtpKeyword = OTP_KEYWORDS.some(keyword =>
                                lowerText.includes(keyword.toLowerCase())
                        );

                        // Fast path: obvious OTP email with exactly one strong candidate.
                        if (hasOtpKeyword && candidates.length === 1) {
                                return candidates[0];
                        }

                        // If there are no candidates and no OTP wording, skip AI entirely.
                        if (!candidates.length && !hasOtpKeyword) {
                                return '';
                        }

                        const candidateMap = new Map(
                                candidates.map(code => [code.toLowerCase(), code])
                        );

                        const result = await ai.run(
                                c.env.ai_model || '@cf/meta/llama-3.1-8b-instruct',
                                {
                                        messages: [
                                                {
                                                        role: 'system',
                                                        content: `
You extract verification codes from emails.

Return ONLY JSON in this exact format:
{"code":"123456"}

Rules:
- Choose ONLY from the provided candidate codes.
- Prefer codes explicitly tied to verification, login, authentication, security, confirmation, or activation.
- Ignore addresses, ZIP/postal codes, order numbers, invoice numbers, tracking numbers, phone numbers, timestamps, account numbers, and reference IDs.
- If no candidate is clearly a verification code, return {"code":""}.
- Do not explain.
`.trim()
                                                },
                                                {
                                                        role: 'user',
                                                        content: `
Sender Name: ${fromName}
Sender Email: ${fromEmail}

Candidate Codes:
${candidates.length ? candidates.join(', ') : '(none)'}

Relevant Text:
${relevantText || searchText}
`.trim()
                                                }
                                        ],
                                        temperature: 0,
                                        max_tokens: 32
                                }
                        );

                        const content =
                                typeof result === 'string'
                                        ? result
                                        : result?.response || '';

                        const json = this.parseJsonResponse(content);
                        if (!json || typeof json.code !== 'string') {
                                return '';
                        }

                        const code = json.code.trim();
                        if (!code || code.length > 8 || /\s/.test(code)) {
                                return '';
                        }

                        // Hard stop: only accept a returned candidate.
                        const matched = candidateMap.get(code.toLowerCase());
                        if (!matched) {
                                return '';
                        }

                        return matched;
                } catch (e) {
                        console.error('验证码提取失败: ', e);
                        return '';
                }
        },

        shouldExtractCode(aiCode, aiCodeFilterStr, email) {
                if (aiCode !== settingConst.aiCode.OPEN) {
                        return false;
                }

                const filterList = aiCodeFilterStr
                        ? aiCodeFilterStr
                                .split(',')
                                .map(item => item.trim().toLowerCase())
                                .filter(Boolean)
                        : [];

                if (filterList.length === 0) {
                        return true;
                }

                const fromEmail = (email.from?.address || '').trim().toLowerCase();
                const fromDomain = emailUtils.getDomain(fromEmail).toLowerCase();

                return filterList.some(item => item === fromEmail || item === fromDomain);
        }
};

export default aiService;