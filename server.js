const express=require('express');
const session=require('express-session');
const Database=require('better-sqlite3');
const crypto=require('crypto');
const fs=require('fs');
const path=require('path');
const PDFDocument=require('pdfkit');
const QRCode=require('qrcode');
const nodemailer = require('nodemailer');

const MAIL_FROM = process.env.MAIL_FROM || 'assis@bid-developpement.com';
const PUBLIC_BASE_URL = String(process.env.PUBLIC_BASE_URL || 'https://bid-developpement.com')
  .trim()
  .replace(/\/+$/, '');
const smtpPort = Number(process.env.ZOHO_SMTP_PORT || 465);
const smtpTransport = process.env.ZOHO_SMTP_USER && process.env.ZOHO_SMTP_PASSWORD
  ? nodemailer.createTransport({
      host: process.env.ZOHO_SMTP_HOST || 'smtppro.zoho.com',
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: process.env.ZOHO_SMTP_USER,
        pass: process.env.ZOHO_SMTP_PASSWORD
      }
    })
  : null;

async function sendApplicationEmail({from, to, subject, html, text, attachments}) {
  if (!smtpTransport) {
    const error = new Error('Zoho SMTP is not configured.');
    error.code = 'EMAIL_SERVICE_NOT_CONFIGURED';
    throw error;
  }

  const toList = Array.isArray(to) ? to.join(', ') : to;
  return smtpTransport.sendMail({
    from: `BID Développement <${from || MAIL_FROM}>`,
    to: toList,
    subject,
    html,
    text,
    attachments: attachments?.map(file => ({
      ...file,
      content: typeof file.content === 'string'
        ? Buffer.from(file.content, 'base64')
        : file.content
    }))
  });
}

const app=express();
const dataDir=process.env.DATA_DIR || path.join(__dirname,'data');
fs.mkdirSync(dataDir,{recursive:true});

const dbPath=process.env.DB_PATH || path.join(dataDir,'Banque Islamique de Développement.sqlite');
const db=new Database(dbPath);
console.log('[DATABASE PATH DIAGNOSTIC]', dbPath);
db.pragma('journal_mode=WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL,balance_cents INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS transactions(
 id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,
 kind TEXT NOT NULL,label TEXT NOT NULL,amount_cents INTEGER NOT NULL,
 balance_after_cents INTEGER NOT NULL,created_at TEXT NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id));

CREATE TABLE IF NOT EXISTS beneficiaries(
 id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,
 name TEXT NOT NULL,account_no TEXT NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS incoming_transfers(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 sender_name TEXT NOT NULL,
 reference TEXT NOT NULL DEFAULT '',
 amount_cents INTEGER NOT NULL,
 condition_type TEXT NOT NULL DEFAULT 'manual',
 condition_text TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'pending',
 created_at TEXT NOT NULL,
 validated_at TEXT,
 FOREIGN KEY(user_id) REFERENCES users(id)
);



CREATE TABLE IF NOT EXISTS admin_deleted_records(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 record_type TEXT NOT NULL,
 record_id INTEGER NOT NULL,
 record_json TEXT NOT NULL,
 deleted_by TEXT NOT NULL DEFAULT 'admin',
 deleted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS external_transfers(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 source_type TEXT NOT NULL,
 source_user_id INTEGER,
 source_admin_id INTEGER,
 beneficiary_name TEXT NOT NULL,
 beneficiary_country TEXT NOT NULL DEFAULT '',
 bank_name TEXT NOT NULL DEFAULT '',
 account_no TEXT NOT NULL DEFAULT '',
 iban TEXT NOT NULL DEFAULT '',
 bic TEXT NOT NULL DEFAULT '',
 amount_cents INTEGER NOT NULL,
 currency TEXT NOT NULL DEFAULT 'USD',
 reason TEXT NOT NULL DEFAULT '',
 beneficiary_email TEXT NOT NULL DEFAULT '',
 beneficiary_phone TEXT NOT NULL DEFAULT '',
 notification_method TEXT NOT NULL DEFAULT 'email',
 notification_language TEXT NOT NULL DEFAULT 'fr',
 bank_origin_country TEXT NOT NULL DEFAULT 'Maroc',
 bank_origin_address TEXT NOT NULL DEFAULT '10, Avenue du Développement, Casablanca, Maroc',
 status TEXT NOT NULL DEFAULT 'pending_verification',
 condition_text TEXT NOT NULL DEFAULT '',
 condition_completed INTEGER NOT NULL DEFAULT 0,
 provider TEXT NOT NULL DEFAULT '',
 provider_transfer_id TEXT NOT NULL DEFAULT '',
 provider_status TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 completed_at TEXT,
 FOREIGN KEY(source_user_id) REFERENCES users(id),
 FOREIGN KEY(source_admin_id) REFERENCES admins(id)
);

CREATE TABLE IF NOT EXISTS admins(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL
);
`);
try{
  db.prepare("ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1").run();
}catch(e){}
function addUserColumn(sql){
 try{
  db.prepare(sql).run();
 }catch(e){}
}

addUserColumn("ALTER TABLE users ADD COLUMN photo_data TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN account_no TEXT");

function addExternalTransferColumn(sql){
 try{
  db.prepare(sql).run();
 }catch(e){}
}
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN notification_method TEXT NOT NULL DEFAULT 'email'");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN notification_language TEXT NOT NULL DEFAULT 'fr'");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN bank_origin_country TEXT NOT NULL DEFAULT 'Maroc'");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN bank_origin_address TEXT NOT NULL DEFAULT '10, Avenue du Développement, Casablanca, Maroc'");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN bank_address TEXT NOT NULL DEFAULT ''");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN bank_bic TEXT NOT NULL DEFAULT ''");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN sender_bank_name TEXT NOT NULL DEFAULT ''");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN sender_bank_address TEXT NOT NULL DEFAULT ''");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN sender_bank_bic TEXT NOT NULL DEFAULT ''");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN sender_rib TEXT NOT NULL DEFAULT ''");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN sender_iban TEXT NOT NULL DEFAULT ''");

// Coordonnées personnalisées de la banque émettrice.
// sender_rib reste réservé au RIB du compte client.
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN sender_bank_country TEXT NOT NULL DEFAULT ''");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN sender_display_name TEXT NOT NULL DEFAULT ''");
addExternalTransferColumn("ALTER TABLE external_transfers ADD COLUMN sender_bank_rib TEXT NOT NULL DEFAULT ''");
function ensureExternalTransferColumn(name,definition){
  const columns=db.prepare('PRAGMA table_info(external_transfers)').all();
  if(!columns.some(column=>column.name===name)){
    db.exec(`ALTER TABLE external_transfers ADD COLUMN ${name} ${definition}`);
  }
}
ensureExternalTransferColumn('beneficiary_bank_details',"TEXT NOT NULL DEFAULT '{}'");
ensureExternalTransferColumn('source_independent_account_id','INTEGER');
ensureExternalTransferColumn("source_independent_holder","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_reference","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_country","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_bank_name","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_bank_address","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_currency","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_holder_email","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_holder_phone","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_holder_address","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_swift","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_iban","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn("source_independent_rib","TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn('sender_bank_transit_number',"TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn('sender_bank_institution_number',"TEXT NOT NULL DEFAULT ''");
ensureExternalTransferColumn('sender_bank_account_number',"TEXT NOT NULL DEFAULT ''");

db.exec(`
CREATE TABLE IF NOT EXISTS admin_transfer_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_name TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  bank_address TEXT NOT NULL DEFAULT '',
  bank_bic TEXT NOT NULL DEFAULT '',
  sender_display_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`);

addUserColumn("ALTER TABLE users ADD COLUMN first_name TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN last_name TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN birth_date TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN birth_place TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN nationality TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN phone TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN address TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN city TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN country TEXT");

addUserColumn("ALTER TABLE users ADD COLUMN id_type TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN id_number TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN id_issue_date TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN id_expiry_date TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN id_country TEXT");

addUserColumn("ALTER TABLE users ADD COLUMN profession TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN employer TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN business_sector TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN monthly_income TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN income_source TEXT");

addUserColumn("ALTER TABLE users ADD COLUMN account_type TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN account_currency TEXT");

addUserColumn("ALTER TABLE users ADD COLUMN first_name TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN last_name TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN birth_date TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN birth_place TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN nationality TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN gender TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN marital_status TEXT");

addUserColumn("ALTER TABLE users ADD COLUMN phone TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN address TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN city TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN country TEXT");

addUserColumn("ALTER TABLE users ADD COLUMN id_type TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN id_number TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN id_issue_date TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN id_expiry_date TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN id_country TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN employer TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN profession TEXT");

addUserColumn("ALTER TABLE users ADD COLUMN business_sector TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN monthly_income_cents INTEGER");
addUserColumn("ALTER TABLE users ADD COLUMN income_source TEXT");

addUserColumn("ALTER TABLE users ADD COLUMN account_type TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN account_currency TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN bank_code TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN branch_code TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN rib_account_number TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN rib_key TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN iban TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN bic TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN bank_country TEXT DEFAULT 'MA'");
addUserColumn("ALTER TABLE users ADD COLUMN notification_method TEXT");
addUserColumn("ALTER TABLE users ADD COLUMN notification_language TEXT NOT NULL DEFAULT 'fr'");

db.exec(`
CREATE TABLE IF NOT EXISTS transfer_tracking(
 id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE,
 transfer_type TEXT NOT NULL, transfer_id INTEGER NOT NULL, user_id INTEGER,
 recipient_email TEXT NOT NULL DEFAULT '', recipient_name TEXT NOT NULL DEFAULT '',
 language TEXT NOT NULL DEFAULT 'fr', reference TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'En cours de traitement', opened_at TEXT, paused_at TEXT,
 paused_total_ms INTEGER NOT NULL DEFAULT 0, released_85 INTEGER NOT NULL DEFAULT 0, released_at TEXT,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(transfer_type,transfer_id)
);
`);

/* BID_REMITTANCE_MODULE_V1 */
db.exec(`
CREATE TABLE IF NOT EXISTS remittance (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 reference TEXT NOT NULL UNIQUE,
 code TEXT NOT NULL UNIQUE,
 tracking_token TEXT NOT NULL UNIQUE,
 sender_name TEXT NOT NULL,
 sender_country TEXT NOT NULL,
 sender_phone TEXT NOT NULL DEFAULT '',
 sender_email TEXT NOT NULL DEFAULT '',
 recipient_name TEXT NOT NULL,
 recipient_country TEXT NOT NULL,
 recipient_phone TEXT NOT NULL DEFAULT '',
 amount_cents INTEGER NOT NULL,
 currency TEXT NOT NULL,
 agency_name TEXT NOT NULL DEFAULT 'Point de service fictif',
 agency_address TEXT NOT NULL DEFAULT 'Adresse d’exemple — non vérifiée',
 condition_text TEXT NOT NULL DEFAULT '',
 condition_date TEXT,
 status TEXT NOT NULL DEFAULT 'créée',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS remittance_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 remittance_id INTEGER NOT NULL,
 event_type TEXT NOT NULL,
 description TEXT NOT NULL,
 event_date TEXT NOT NULL,
 FOREIGN KEY(remittance_id) REFERENCES remittance(id)
);
CREATE INDEX IF NOT EXISTS idx_remittance_history
 ON remittance_history(remittance_id,event_date,id);
`);

/* BID_DOCUMENTARY_CREDIT_MODULE_V1 */
db.exec(`
CREATE TABLE IF NOT EXISTS documentary_credits (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 reference TEXT NOT NULL UNIQUE,
 country TEXT NOT NULL DEFAULT '',
 language TEXT NOT NULL DEFAULT 'fr',

 issuer_bank TEXT NOT NULL DEFAULT '',
 issuer_address TEXT NOT NULL DEFAULT '',
 issuer_bic TEXT NOT NULL DEFAULT '',
 issuer_branch TEXT NOT NULL DEFAULT '',

 applicant_name TEXT NOT NULL DEFAULT '',
 beneficiary_name TEXT NOT NULL DEFAULT '',
 applicant_bank TEXT NOT NULL DEFAULT '',
 beneficiary_bank TEXT NOT NULL DEFAULT '',

 amount REAL NOT NULL DEFAULT 0,
 currency TEXT NOT NULL DEFAULT 'USD',
 issue_date TEXT NOT NULL DEFAULT '',
 expiry_date TEXT NOT NULL DEFAULT '',
 presentation_place TEXT NOT NULL DEFAULT '',

 credit_type TEXT NOT NULL DEFAULT 'IRREVOCABLE',
 applicable_rules TEXT NOT NULL DEFAULT 'UCP 600',
 advising_bank TEXT NOT NULL DEFAULT '',
 advising_bank_bic TEXT NOT NULL DEFAULT '',
 confirming_bank TEXT NOT NULL DEFAULT '',
 confirming_bank_bic TEXT NOT NULL DEFAULT '',
 nominated_bank TEXT NOT NULL DEFAULT '',
 nominated_bank_bic TEXT NOT NULL DEFAULT '',
 available_by TEXT NOT NULL DEFAULT 'SIGHT',
 drafts_at TEXT NOT NULL DEFAULT '',
 partial_shipments TEXT NOT NULL DEFAULT 'ALLOWED',
 transshipment TEXT NOT NULL DEFAULT 'ALLOWED',
 place_of_receipt TEXT NOT NULL DEFAULT '',
 port_of_loading TEXT NOT NULL DEFAULT '',
 port_of_discharge TEXT NOT NULL DEFAULT '',
 final_destination TEXT NOT NULL DEFAULT '',
 latest_shipment_date TEXT NOT NULL DEFAULT '',
 incoterms TEXT NOT NULL DEFAULT '',
 presentation_period_days TEXT NOT NULL DEFAULT '',
 confirmation_instructions TEXT NOT NULL DEFAULT '',
 bank_charges TEXT NOT NULL DEFAULT '',
 amount_tolerance TEXT NOT NULL DEFAULT '',
 head_foreign TEXT NOT NULL DEFAULT '',

 goods_description TEXT NOT NULL DEFAULT '',
 required_documents TEXT NOT NULL DEFAULT '',
 terms_conditions TEXT NOT NULL DEFAULT '',

 approval_name TEXT NOT NULL DEFAULT '',
 approval_reference TEXT NOT NULL DEFAULT '',

 status TEXT NOT NULL DEFAULT 'BROUILLON',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documentary_credit_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 credit_id INTEGER NOT NULL,
 event_type TEXT NOT NULL,
 description TEXT NOT NULL,
 event_date TEXT NOT NULL,
 FOREIGN KEY(credit_id)
   REFERENCES documentary_credits(id)
   ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_documentary_credit_history
 ON documentary_credit_history(credit_id,event_date,id);
`);

// Jeton public de vérification LC : migration sans suppression des dossiers.
const lcColumns = db.prepare("PRAGMA table_info(documentary_credits)").all();
if (!lcColumns.some(column => column.name === 'verification_token')) {
 db.exec("ALTER TABLE documentary_credits ADD COLUMN verification_token TEXT NOT NULL DEFAULT ''");
}
db.prepare(`
 UPDATE documentary_credits
 SET verification_token=lower(hex(randomblob(24)))
 WHERE verification_token=''
`).run();

// Migration additive : pays du bénéficiaire, sans suppression des dossiers existants.
const beneficiaryCountryColumn = db.prepare(
 "PRAGMA table_info(documentary_credits)"
).all();
if (!beneficiaryCountryColumn.some(column => column.name === 'beneficiary_country')) {
 db.exec("ALTER TABLE documentary_credits ADD COLUMN beneficiary_country TEXT NOT NULL DEFAULT ''");
}

// Migration additive MT700 : les anciens dossiers sont conservés.
const LC_MT700_COLUMNS = {
 credit_type: "TEXT NOT NULL DEFAULT 'IRREVOCABLE'",
 applicable_rules: "TEXT NOT NULL DEFAULT 'UCP 600'",
 advising_bank: "TEXT NOT NULL DEFAULT ''",
 advising_bank_bic: "TEXT NOT NULL DEFAULT ''",
 confirming_bank: "TEXT NOT NULL DEFAULT ''",
 confirming_bank_bic: "TEXT NOT NULL DEFAULT ''",
 nominated_bank: "TEXT NOT NULL DEFAULT ''",
 nominated_bank_bic: "TEXT NOT NULL DEFAULT ''",
 available_by: "TEXT NOT NULL DEFAULT 'SIGHT'",
 drafts_at: "TEXT NOT NULL DEFAULT ''",
 partial_shipments: "TEXT NOT NULL DEFAULT 'ALLOWED'",
 transshipment: "TEXT NOT NULL DEFAULT 'ALLOWED'",
 place_of_receipt: "TEXT NOT NULL DEFAULT ''",
 port_of_loading: "TEXT NOT NULL DEFAULT ''",
 port_of_discharge: "TEXT NOT NULL DEFAULT ''",
 final_destination: "TEXT NOT NULL DEFAULT ''",
 latest_shipment_date: "TEXT NOT NULL DEFAULT ''",
 incoterms: "TEXT NOT NULL DEFAULT ''",
 presentation_period_days: "TEXT NOT NULL DEFAULT ''",
 confirmation_instructions: "TEXT NOT NULL DEFAULT ''",
 bank_charges: "TEXT NOT NULL DEFAULT ''",
 amount_tolerance: "TEXT NOT NULL DEFAULT ''",
 head_foreign: "TEXT NOT NULL DEFAULT ''"
};

const existingLcColumns = new Set(
 db.prepare("PRAGMA table_info(documentary_credits)").all()
   .map(column => column.name)
);

for (const [column, definition] of Object.entries(LC_MT700_COLUMNS)) {
 if (!existingLcColumns.has(column)) {
  db.exec(
   "ALTER TABLE documentary_credits ADD COLUMN " +
   column + " " + definition
  );
 }
}

app.set('trust proxy',1);
app.use(express.json({ limit: '20mb' }));
app.use(session({
 secret:process.env.SESSION_SECRET || 'change-this-secret-before-production',
 resave:false,saveUninitialized:false,
 cookie:{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:86400000}
}
));

const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const now=()=>new Date().toISOString();

function regenerateSession(req, callback) {
  req.session.regenerate(err => {
    if (err) return callback(err);
    callback(null);
  });
}

/* BID_INDEPENDENT_ACCOUNTS_V1 */
db.exec(`
CREATE TABLE IF NOT EXISTS independent_accounts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 reference TEXT UNIQUE,
 holder TEXT NOT NULL,
 country TEXT NOT NULL,
 bank_name TEXT NOT NULL,
 bank_address TEXT NOT NULL DEFAULT '',
 currency TEXT NOT NULL,
 balance_cents INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'active',
 opened_at TEXT NOT NULL,
 notes TEXT NOT NULL DEFAULT '',
 archived_at TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS independent_account_movements (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 account_id INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('opening','credit','debit')),
 amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
 description TEXT NOT NULL,
 balance_after_cents INTEGER NOT NULL,
 created_at TEXT NOT NULL,
 created_by INTEGER,
 FOREIGN KEY(account_id) REFERENCES independent_accounts(id)
);
CREATE INDEX IF NOT EXISTS idx_independent_movements_account_date
 ON independent_account_movements(account_id, created_at, id);
`);

/* BID_INDEPENDENT_INTERNAL_TRANSFERS_V1 */
db.exec(`
CREATE TABLE IF NOT EXISTS independent_internal_transfers (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 reference TEXT NOT NULL UNIQUE,
 source_user_id INTEGER NOT NULL,
 destination_independent_account_id INTEGER NOT NULL,
 sender_snapshot_json TEXT NOT NULL,
 beneficiary_snapshot_json TEXT NOT NULL,
 amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
 currency TEXT NOT NULL,
 reason TEXT NOT NULL DEFAULT '',
 condition_text TEXT NOT NULL DEFAULT '',
 notification_method TEXT NOT NULL DEFAULT 'email',
 notification_language TEXT NOT NULL DEFAULT 'fr',
 status TEXT NOT NULL DEFAULT 'preparation'
  CHECK(status IN ('preparation','awaiting_conditions','conditions_satisfied','executed','refused')),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 executed_at TEXT,
 created_by INTEGER,
 executed_by INTEGER
);

CREATE INDEX IF NOT EXISTS idx_independent_internal_transfers_source
 ON independent_internal_transfers(source_user_id, created_at);

CREATE INDEX IF NOT EXISTS idx_independent_internal_transfers_destination
 ON independent_internal_transfers(destination_independent_account_id, created_at);

CREATE INDEX IF NOT EXISTS idx_independent_internal_transfers_status
 ON independent_internal_transfers(status, created_at);

CREATE TABLE IF NOT EXISTS independent_internal_transfer_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 transfer_id INTEGER NOT NULL,
 old_status TEXT NOT NULL DEFAULT '',
 new_status TEXT NOT NULL,
 note TEXT NOT NULL DEFAULT '',
 changed_by INTEGER,
 created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_independent_internal_transfer_history
 ON independent_internal_transfer_history(transfer_id, created_at, id);

CREATE TABLE IF NOT EXISTS independent_account_messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 account_id INTEGER NOT NULL,
 related_transfer_id INTEGER,
 title TEXT NOT NULL,
 body TEXT NOT NULL,
 language TEXT NOT NULL DEFAULT 'fr',
 created_at TEXT NOT NULL,
 read_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_independent_account_messages
 ON independent_account_messages(account_id, created_at, id);
`);

function ensureIndependentAccountColumn(name,definition){
 const columns=db.prepare('PRAGMA table_info(independent_accounts)').all();
 if(!columns.some(column=>column.name===name)){
  db.exec(`ALTER TABLE independent_accounts ADD COLUMN ${name} ${definition}`);
 }
}
ensureIndependentAccountColumn('holder_email',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('holder_phone',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('holder_address',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('holder_photo',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('swift',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('iban',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('rib',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_transit_number',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_institution_number',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_account_number',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_account_bic',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_account_iban',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_account_rib',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_bank_code',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_branch_code',"TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('bank_rib_key',"TEXT NOT NULL DEFAULT ''");

const BankCountryCodes={
 'Maroc':'MA','Cameroun':'CM','France':'FR','Émirats arabes unis':'AE',
 'Canada':'CA','États-Unis':'US','Israël':'IL','Royaume-Uni':'GB',
 'Îles Caïmans':'KY','Arabie saoudite':'SA','Suisse':'CH','Qatar':'QA'
};
const BankCountryCurrencies={
 'Maroc':'MAD','Cameroun':'XAF','France':'EUR','Émirats arabes unis':'AED',
 'Canada':'CAD','États-Unis':'USD','Israël':'ILS','Royaume-Uni':'GBP',
 'Îles Caïmans':'KYD','Arabie saoudite':'SAR','Suisse':'CHF','Qatar':'QAR'
};
function independentCoordinates(country,bank,reference){
 const token=value=>String(value||'').normalize('NFD')
  .replace(/[\u0300-\u036f]/g,'').toUpperCase()
  .replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,20)||'BANQUE';
 const prefix=`NONVALID-${BankCountryCodes[country]||'XX'}-${token(bank)}`;
 const ref=token(reference||'COMPTE');
 return {
  swift:`${prefix}-SWIFT-${ref}`,
  iban:`${prefix}-IBAN-${ref}`,
  rib:`${prefix}-RIB-${ref}`
 };
}
function independentAccountWithCoordinates(account){
 if(!account)return account;
 const {login_password_salt,login_password_hash,...safeAccount}=account;
 const bankLoginPath=account.login_username
  ?'/banques/'+independentBankSlug(account.country,account.bank_name):'';
 return {
  ...safeAccount,
  swift:account.swift||'',
  iban:account.iban||'',
  rib:account.rib||'',
  bank_login_path:bankLoginPath,
  bank_login_url:bankLoginPath
   ?String(process.env.PUBLIC_BASE_URL||'https://bid-developpement.com').replace(/\/+$/,'')+bankLoginPath:''
 };
}


function validateExternalBankDetails({accountNo,iban,bic}){
  const cleanIban=String(iban||'').replace(/\s+/g,'').toUpperCase();
  const cleanAccount=String(accountNo||'').trim();
  const cleanBic=String(bic||'').replace(/\s+/g,'').toUpperCase();

  if(!/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(cleanBic)){
    return {ok:false,error:'INVALID_BIC_FORMAT'};
  }

  if(cleanIban){
    if(!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(cleanIban) ||
       cleanIban.length<15 || cleanIban.length>34){
      return {ok:false,error:'INVALID_IBAN_FORMAT'};
    }

    const rearranged=cleanIban.slice(4)+cleanIban.slice(0,4);
    let remainder=0;
    for(const char of rearranged){
      const digits=char>='A'&&char<='Z'
        ? String(char.charCodeAt(0)-55)
        : char;
      for(const digit of digits){
        remainder=(remainder*10+Number(digit))%97;
      }
    }
    if(remainder!==1){
      return {ok:false,error:'INVALID_IBAN_CHECKSUM'};
    }
  }else if(!/^[A-Za-z0-9][A-Za-z0-9 .\/-]{2,33}$/.test(cleanAccount)){
    return {ok:false,error:'INVALID_ACCOUNT_NUMBER_FORMAT'};
  }

  return {ok:true,level:'format_and_checksum_only'};
}

const PUBLISHED_BANK_ACCOUNT_FORMATS=[
  {country:'Canada',bank:'Royal Bank of Canada (RBC)',localBic:'ROYCCAT2',institutionNumber:'003',transitPattern:/^\d{5}$/,accountPattern:/^\d{7}$/},
  {country:'Canada',bank:'Bank of Montreal (BMO)',localBic:'BOFMCAM2',institutionNumber:'001',transitPattern:/^\d{5}$/,accountPattern:/^\d{11}$/},
  {country:'Îles Caïmans',bank:'Cayman National Bank',localBic:'CNATKYKY',transitPattern:null,accountPattern:/^\d{8}$/},
  {country:'Îles Caïmans',bank:'Butterfield Bank (Cayman)',localBic:'BNTBKYKYXXX',transitPattern:null,accountPattern:/^\d{1,13}$/}
];
function normalizeBankCatalogKey(value){
  return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
}
function publishedBankAccountFormat(country,bank){
  const normalizedCountry=normalizeBankCatalogKey(country);
  const normalizedBank=normalizeBankCatalogKey(bank);
  return PUBLISHED_BANK_ACCOUNT_FORMATS.find(item=>
    normalizeBankCatalogKey(item.country)===normalizedCountry&&
    normalizeBankCatalogKey(item.bank)===normalizedBank
  )||null;
}
function validatePublishedBankAccountDetails(country,bank,details={}){
  const format=publishedBankAccountFormat(country,bank);
  if(!format)return {ok:true,format:null,details:{transit_number:'',institution_number:'',account_number:'',local_bic:''}};
  const transitNumber=String(details.transit_number||'').trim();
  const institutionNumber=String(details.institution_number||'').trim();
  const accountNumber=String(details.account_number||'').trim();
  const localBic=String(details.local_bic||'').trim().toUpperCase();
  if(!format.accountPattern.test(accountNumber))return {ok:false,error:'BANK_ACCOUNT_NUMBER_FORMAT_INVALID'};
  if(format.transitPattern){
    if(!format.transitPattern.test(transitNumber))return {ok:false,error:'BANK_TRANSIT_NUMBER_FORMAT_INVALID'};
    if(institutionNumber!==format.institutionNumber)return {ok:false,error:'BANK_INSTITUTION_NUMBER_INVALID'};
  }else if(transitNumber||institutionNumber){
    return {ok:false,error:'BANK_TRANSIT_NOT_USED'};
  }
  if(localBic&&localBic!==format.localBic)return {ok:false,error:'LOCAL_BANK_BIC_MISMATCH'};
  return {ok:true,format,details:{
    transit_number:transitNumber,
    institution_number:format.institutionNumber||'',
    account_number:accountNumber,
    local_bic:format.localBic
  }};
}

const INDEPENDENT_BANK_COUNTRY_RULES={
  'Maroc':{banks:['Attijariwafa bank','BANK OF AFRICA'],bicCountry:'MA',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'rib',label:'RIB marocain (24 chiffres)',pattern:'^\\d{24}$',required:true}
  ],source:'https://www.bkam.ma/content/download/344793/2923805/DERI-BULLETIN%20TRIMESTRIEL%202006-Q3.pdf',note:'Le Maroc n’apparaît pas dans le registre IBAN ISO 13616 de SWIFT; le RIB est demandé. Le BIC exact reste à confirmer auprès de la banque.'},
  'Cameroun':{banks:['Afriland First Bank','BICEC'],bicCountry:'CM',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'rib',label:'RIB camerounais (23 chiffres)',pattern:'^\\d{23}$',required:true}
  ],source:'https://www.cnps.cm/images/communiques/COMMUNIQUE_N_22_SUR_LES_PAIEMENTS.pdf',note:'Le registre IBAN ISO 13616 de SWIFT ne répertorie pas le Cameroun. Le format RIB documenté comprend code banque, guichet, compte et clé. Le BIC exact doit être repris des instructions de la banque; il n’est pas comparé à un référentiel bancaire.'},
  'France':{banks:['BNP Paribas','Société Générale'],bicCountry:'FR',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'iban',label:'IBAN français (27 caractères)',pattern:'^FR\\d{2}\\d{10}[A-Z0-9]{11}\\d{2}$',type:'iban',required:true},
    {key:'rib',label:'RIB national (23 caractères)',pattern:'^\\d{5}\\d{5}[A-Z0-9]{11}\\d{2}$',required:false}
  ],source:'https://www.swift.com/swift-resource/9606/download',note:'Le RIB est facultatif si le titulaire fournit déjà son IBAN.'},
  'Émirats arabes unis':{banks:['Emirates NBD','First Abu Dhabi Bank'],bicCountry:'AE',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'iban',label:'IBAN des Émirats (23 caractères)',pattern:'^AE\\d{21}$',type:'iban',required:true}
  ],source:'https://www.swift.com/swift-resource/9606/download',note:'Le BBAN et l’identifiant de banque sont déjà inclus dans l’IBAN; aucun compte distinct n’est concaténé.'},
  'Canada':{banks:['Royal Bank of Canada (RBC)','Bank of Montreal (BMO)'],bicCountry:'CA',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'transit_number',label:'Transit / succursale (5 chiffres)',pattern:'^\\d{5}$',required:true},
    {key:'institution_number',label:'Numéro d’institution (3 chiffres)',pattern:'^\\d{3}$',required:true},
    {key:'account_number',label:'Numéro de compte / virement',required:true}
  ],source:'https://www.rbcroyalbank.com/banking-services/wire-transfer.html',note:'RBC documente 7 chiffres de compte; BMO documente un numéro de compte de virement de 11 chiffres (4+7).',bankOverrides:{
    'Royal Bank of Canada (RBC)':{accountPattern:'^\\d{7}$',institutionNumber:'003',bic:'ROYCCAT2',extraSource:'https://www.rbcroyalbank.com/banking-services/wire-transfer.html'},
    'Bank of Montreal (BMO)':{accountPattern:'^\\d{11}$',institutionNumber:'001',bic:'BOFMCAM2',extraSource:'https://www.bmo.com/accueil/popups/particuliers/foire-aux-questions-et-conseils'}
  }},
  'États-Unis':{banks:['JPMorgan Chase','Bank of America'],bicCountry:'US',fields:[
    {key:'bic',label:'BIC / SWIFT (international)',type:'bic',required:true},
    {key:'transit_number',label:'ABA routing number (9 chiffres)',pattern:'^\\d{9}$',required:true},
    {key:'account_number',label:'Numéro de compte (longueur selon la banque)',required:true}
  ],source:'https://www.aba.com/news-research/analysis-guides/routing-number-policy-procedures',note:'L’ABA publie la longueur à 9 chiffres du routing number; la longueur du compte dépend de la banque et n’est pas déduite ici.'},
  'Israël':{banks:['Bank Leumi','Bank Hapoalim'],bicCountry:'IL',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'iban',label:'IBAN israélien (23 chiffres après IL)',pattern:'^IL\\d{21}$',type:'iban',required:true}
  ],source:'https://www.swift.com/swift-resource/9606/download',note:'Le BBAN israélien comprend déjà les identifiants banque, agence et compte; le système demande l’IBAN sans reconstruire ces éléments.'},
  'Royaume-Uni':{banks:['HSBC UK','Barclays'],bicCountry:'GB',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'iban',label:'IBAN britannique (22 caractères)',pattern:'^GB\\d{2}[A-Z]{4}\\d{14}$',type:'iban',required:true},
    {key:'transit_number',label:'Sort code (6 chiffres)',pattern:'^\\d{6}$',required:true},
    {key:'account_number',label:'Numéro de compte (8 chiffres)',pattern:'^\\d{8}$',required:true}
  ],source:'https://www.swift.com/swift-resource/9606/download',note:'Le sort code et le compte sont des champs domestiques distincts; l’IBAN reste saisi séparément.'},
  'Îles Caïmans':{banks:['Cayman National Bank','Butterfield Bank (Cayman)'],bicCountry:'KY',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'account_number',label:'Numéro de compte fourni par la banque',required:true}
  ],source:'https://www.caymannational.com/images/documents/Wire-Transfers-to-CNB-Guide-27Nov24.pdf',note:'Pas de RIB/IBAN ni de transit établi ici. Cayman National documente 8 chiffres; Butterfield jusqu’à 13 chiffres dans le format ACH cité. Ne pas compléter les zéros.',bankOverrides:{
    'Cayman National Bank':{accountPattern:'^\\d{8}$',bic:'CNATKYKY',extraSource:'https://www.caymannational.com/images/documents/Wire-Transfers-to-CNB-Guide-27Nov24.pdf'},
    'Butterfield Bank (Cayman)':{accountPattern:'^\\d{1,13}$',bic:'BNTBKYKYXXX',extraSource:'https://www.butterfieldgroup.com/sites/butterfield-corp/files/2025-11/CAYMAN%20Standard%20Settlement%20Instructions%20September%202025.pdf'}
  }},
  'Arabie saoudite':{banks:['Saudi National Bank','Al Rajhi Bank'],bicCountry:'SA',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'iban',label:'IBAN saoudien (24 caractères)',pattern:'^SA\\d{22}$',type:'iban',required:true}
  ],source:'https://www.swift.com/swift-resource/9606/download',note:'L’identifiant banque est intégré à l’IBAN; le numéro de compte n’est pas redemandé séparément.'},
  'Suisse':{banks:['UBS Switzerland AG','Zürcher Kantonalbank (ZKB)'],bicCountry:'CH',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'iban',label:'IBAN suisse (21 caractères)',pattern:'^CH\\d{19}$',type:'iban',required:true}
  ],source:'https://www.six-group.com/en/products-services/banking-services/payment-standardization/standards/iban.html',note:'L’IBAN suisse comporte 21 caractères et commence par CH. Le clearing est intégré à l’IBAN. Saisir les coordonnées fournies par la banque.',bankOverrides:{
    'UBS Switzerland AG':{bic:'UBSWCHZH80A',extraSource:'https://www.ubs.com/ch/en/help/payments/iban.html'},
    'Zürcher Kantonalbank (ZKB)':{bic:'ZKBKCHZZ80A',extraSource:'https://www.zkb.ch/en/legal/general-information.html'}
  }},
  'Qatar':{banks:['Qatar National Bank (QNB)','Commercial Bank of Qatar'],bicCountry:'QA',fields:[
    {key:'bic',label:'BIC / SWIFT',type:'bic',required:true},
    {key:'iban',label:'IBAN qatari (29 caractères)',pattern:'^QA\\d{2}[A-Z]{4}[A-Z0-9]{21}$',type:'iban',required:true}
  ],source:'https://www.swift.com/swift-resource/9606/download',note:'Le code banque de 4 lettres est inclus dans l’IBAN qatari.'}
};
function independentBankCoordinateFormat(country,bank){
  const rule=INDEPENDENT_BANK_COUNTRY_RULES[String(country||'').trim()];
  if(!rule||!rule.banks.includes(String(bank||'').trim()))return null;
  const override=rule.bankOverrides?.[bank]||{};
  const fields=rule.fields.map(field=>{
    const result={...field};
    if(result.key==='bic'){
      result.pattern='^[A-Z]{4}'+rule.bicCountry+'[A-Z0-9]{2}(?:[A-Z0-9]{3})?$';
      if(override.bic)result.expectedValue=override.bic;
    }
    if(result.key==='institution_number'&&override.institutionNumber){
      result.pattern='^'+override.institutionNumber+'$';
      result.expectedValue=override.institutionNumber;
    }
    if(result.key==='account_number'&&override.accountPattern)result.pattern=override.accountPattern;
    return result;
  });
  return {...rule,fields,bank,override};
}
function independentIbanChecksumValid(value){
  const iban=String(value||'').replace(/\s+/g,'').toUpperCase();
  if(!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban))return false;
  const rearranged=iban.slice(4)+iban.slice(0,4);
  let remainder=0;
  for(const char of rearranged){
    const digits=char>='A'&&char<='Z'
      ?String(char.charCodeAt(0)-55):char;
    for(const digit of digits){
      remainder=(remainder*10+Number(digit))%97;
    }
  }
  return remainder===1;
}

function validateIndependentBankCoordinates(country,bank,details={}){
  const format=independentBankCoordinateFormat(country,bank);
  if(!format)return {ok:false,error:'BANK_COORDINATE_RULE_NOT_FOUND'};

  const values={};

  for(const field of format.fields){
    const raw=String(details[field.key]??'').trim();
    const compact=field.type==='iban'||field.type==='bic'||
      field.key==='rib'||field.key==='transit_number'||
      field.key==='institution_number'||field.key==='bank_code'||
      field.key==='branch_code'||field.key==='rib_key'
      ?raw.replace(/\s+/g,'').toUpperCase():raw;

    if(field.required&&!compact){
      return {ok:false,error:'BANK_FIELD_REQUIRED',field:field.key};
    }

    if(country==='Suisse'&&compact&&field.pattern&&!new RegExp(field.pattern).test(compact)){
      return {ok:false,error:'BANK_FIELD_FORMAT_INVALID',field:field.key};
    }

    if(country==='Suisse'&&compact&&field.expectedValue&&compact!==field.expectedValue){
      return {ok:false,error:'BANK_FIELD_BANK_MISMATCH',field:field.key};
    }

    if(country==='Suisse'&&field.key==='iban'&&compact&&
       !independentIbanChecksumValid(compact)){
      return {ok:false,error:'INVALID_IBAN_CHECKSUM',field:field.key};
    }

    values[field.key]=compact;
  }

  return {ok:true,format,values};
}
async function sendInfobipSms({to, text}){

  const baseUrl =
    String(
      process.env.INFOBIP_BASE_URL ||
      'https://api.infobip.com'
    ).replace(/\/+$/, '');

  const apiKey =
    String(process.env.INFOBIP_API_KEY || '').trim();

  const sender =
    String(process.env.INFOBIP_SENDER_ID || '').trim();

  if(!apiKey){
    throw new Error('INFOBIP_API_KEY is not configured');
  }

  if(!sender){
    throw new Error('INFOBIP_SENDER_ID is not configured');
  }

  let phone =
    String(to || '')
      .trim()
      .replace(/[^\d+]/g,'');

  if(phone.startsWith('00')){
    phone = '+' + phone.slice(2);
  }

  if(!phone.startsWith('+')){
    throw new Error('PHONE_MUST_USE_INTERNATIONAL_FORMAT');
  }

  const response =
    await fetch(
      `${baseUrl}/sms/3/messages`,
      {
        method:'POST',

        headers:{
          Authorization:`App ${apiKey}`,
          'Content-Type':'application/json',
          Accept:'application/json'
        },

        body:JSON.stringify({
          messages:[
            {
              sender:sender,

              destinations:[
                {
                  to:phone
                }
              ],

              content:{
                text:String(text || '')
              }
            }
          ]
        })
      }
    );

  const data =
    await response.json().catch(
      ()=>({})
    );

  if(!response.ok){

    throw new Error(
      `Infobip SMS error ${response.status}: ` +
      JSON.stringify(data)
    );

  }

  return data;
}
async function sendAccountCreationEmail({
  to,
  firstName,
  lastName,
  email,
  password,
  iban,
  bic,
  language = 'fr'
}) {

  if (!smtpTransport) {
    const error = new Error('Zoho SMTP non configuré : e-mail de création non envoyé.');
    error.code = 'EMAIL_SERVICE_NOT_CONFIGURED';
    throw error;
  }

  const translations = {

    fr: {
      subject: 'Confirmation de création de votre compte',
      greeting: `Bonjour ${firstName} ${lastName},`,
      created:
        'Votre compte auprès de la Banque Islamique de Développement a été créé avec succès.',
      loginInfo: 'Informations de connexion',
      email: 'E-mail',
      password: 'Mot de passe',
      bankInfo: 'Coordonnées bancaires',
      bank: 'Banque',
      address: 'Adresse',
      iban: 'IBAN',
      bic: 'BIC',
      access:
        'Connectez-vous avec le mot de passe choisi lors de votre inscription. Pour votre sécurité, il ne sera pas envoyé par e-mail.',
      button: '🔐 Se connecter à mon espace client'
    },

    en: {
      subject: 'Account Creation Confirmation',
      greeting: `Hello ${firstName} ${lastName},`,
      created:
        'Your account with Banque Islamique de Développement has been successfully created.',
      loginInfo: 'Login Information',
      email: 'Email',
      password: 'Password',
      bankInfo: 'Bank Details',
      bank: 'Bank',
      address: 'Address',
      iban: 'IBAN',
      bic: 'BIC',
      access:
        'Sign in with the password you chose during registration. For your security, it is not sent by email.',
      button: '🔐 Sign in to my client area'
    },

    ar: {
      subject: 'تأكيد إنشاء حسابك',
      greeting: `مرحباً ${firstName} ${lastName}،`,
      created:
        'تم إنشاء حسابك لدى بنك التنمية الإسلامي بنجاح.',
      loginInfo: 'معلومات تسجيل الدخول',
      email: 'البريد الإلكتروني',
      password: 'كلمة المرور',
      bankInfo: 'البيانات المصرفية',
      bank: 'البنك',
      address: 'العنوان',
      iban: 'IBAN',
      bic: 'BIC',
      access:
        'سجّل الدخول باستخدام كلمة المرور التي اخترتها عند التسجيل. حفاظاً على أمانك، لن يتم إرسالها عبر البريد الإلكتروني.',
      button: '🔐 تسجيل الدخول إلى مساحة العميل'
    }

  };

  const subject =
    'Confirmation de création de votre compte | Account Creation Confirmation | تأكيد إنشاء حسابك';

  try {

    const result = await sendApplicationEmail({

      from: 'contactadministration@bid-developpement.com',

      to: [to],

      subject: subject,

      html: `

        <div style="font-family:Arial,sans-serif;line-height:1.6;color:#222;">

          <!-- FRANÇAIS -->

          <div style="padding:20px;border-bottom:1px solid #ddd;">

            <h2 style="color:#073d34;">
              Banque Islamique de Développement
            </h2>

            <h3>${translations.fr.greeting}</h3>

            <p>
              ${translations.fr.created}
            </p>

            <h3>${translations.fr.loginInfo}</h3>

            <p>
              <strong>${translations.fr.email} :</strong> ${email}<br>
            </p>

            <h3>${translations.fr.bankInfo}</h3>

            <p>
              <strong>${translations.fr.bank} :</strong>
              Banque Islamique de Développement<br>

              <strong>${translations.fr.address} :</strong>
              10, Avenue du Développement, Casablanca, Maroc<br>

              <strong>${translations.fr.iban} :</strong>
              ${iban}<br>

              <strong>${translations.fr.bic} :</strong>
              ${bic}
            </p>

            <p>
              ${translations.fr.access}
            </p>

            <p style="margin:25px 0;">
              <a
                href="${PUBLIC_BASE_URL}/client"
                style="display:inline-block;padding:12px 22px;background:#087f68;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;"
              >
                ${translations.fr.button}
              </a>
            </p>

          </div>


          <!-- ENGLISH -->

          <div style="padding:20px;border-bottom:1px solid #ddd;">

            <h2 style="color:#073d34;">
              Banque Islamique de Développement
            </h2>

            <h3>${translations.en.greeting}</h3>

            <p>
              ${translations.en.created}
            </p>

            <h3>${translations.en.loginInfo}</h3>

            <p>
              <strong>${translations.en.email} :</strong> ${email}<br>
            </p>

            <h3>${translations.en.bankInfo}</h3>

            <p>
              <strong>${translations.en.bank} :</strong>
              Banque Islamique de Développement<br>

              <strong>${translations.en.address} :</strong>
              10, Avenue du Développement, Casablanca, Maroc<br>

              <strong>${translations.en.iban} :</strong>
              ${iban}<br>

              <strong>${translations.en.bic} :</strong>
              ${bic}
            </p>

            <p>
              ${translations.en.access}
            </p>

            <p style="margin:25px 0;">
              <a
                href="${PUBLIC_BASE_URL}/client"
                style="display:inline-block;padding:12px 22px;background:#087f68;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;"
              >
                ${translations.en.button}
              </a>
            </p>

          </div>


          <!-- العربية -->

          <div
            dir="rtl"
            lang="ar"
            style="padding:20px;text-align:right;"
          >

            <h2 style="color:#073d34;">
              بنك التنمية الإسلامي
            </h2>

            <h3>${translations.ar.greeting}</h3>

            <p>
              ${translations.ar.created}
            </p>

            <h3>${translations.ar.loginInfo}</h3>

            <p>
              <strong>${translations.ar.email} :</strong> ${email}<br>
            </p>

            <h3>${translations.ar.bankInfo}</h3>

            <p>
              <strong>${translations.ar.bank} :</strong>
              Banque Islamique de Développement<br>

              <strong>${translations.ar.address} :</strong>
              10, Avenue du Développement, Casablanca, Maroc<br>

              <strong>${translations.ar.iban} :</strong>
              ${iban}<br>

              <strong>${translations.ar.bic} :</strong>
              ${bic}
            </p>

            <p>
              ${translations.ar.access}
            </p>

            <p style="margin:25px 0;">
              <a
                href="${PUBLIC_BASE_URL}/client"
                style="display:inline-block;padding:12px 22px;background:#087f68;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;"
              >
                ${translations.ar.button}
              </a>
            </p>

          </div>

        </div>

      `

    });

    console.log('Email envoyé:', result);

    return result;

  } catch(error) {

    console.error('Erreur envoi email:', error);

    throw error;

  }

}

async function generateInternalTransferAttestationPdf(transfer, lang='fr'){
  const translations={
    fr:{bankTitle:'Banque Islamique de Développement',title:'ATTESTATION DE VIREMENT',transfer:'Virement n°',reference:'Réf.',date:'Date d’exécution',amount:'Montant',sender:'ÉMETTEUR',beneficiary:'BÉNÉFICIAIRE',holder:'Titulaire',account:'Compte / IBAN / RIB',bank:'Banque',reason:'Motif',noReason:'Non renseigné',locale:'fr-FR'},
    en:{bankTitle:'Islamic Development Bank',title:'ATTESTATION DE VIREMENT',transfer:'Transfer no.',reference:'Ref.',date:'Execution date',amount:'Amount',sender:'SENDER',beneficiary:'BENEFICIARY',holder:'Account holder',account:'Account / IBAN / RIB',bank:'Bank',reason:'Purpose',noReason:'Not provided',locale:'en-US'},
    ar:{bankTitle:'بنك التنمية الإسلامي',title:'ATTESTATION DE VIREMENT',transfer:'رقم التحويل',reference:'مرجع',date:'تاريخ التنفيذ',amount:'المبلغ',sender:'المُرسِل',beneficiary:'المستفيد',holder:'صاحب الحساب',account:'الحساب / IBAN / RIB',bank:'البنك',reason:'السبب',noReason:'غير محدد',locale:'ar'}
  };
  const t=translations[lang]||translations.fr;
  const fontPath=path.join(__dirname,'fonts','NotoSansArabic[wdth,wght].ttf');
  const doc=new PDFDocument({size:'A4',margin:48});
  const chunks=[];
  doc.on('data',chunk=>chunks.push(chunk));
  const finished=new Promise((resolve,reject)=>{
    doc.once('end',()=>resolve(Buffer.concat(chunks)));
    doc.once('error',reject);
  });
  const logoPath=path.join(__dirname,'IMG_4145.jpeg');
  if(fs.existsSync(logoPath)){
    doc.image(logoPath,48,34,{fit:[58,58]});
    doc.image(logoPath,doc.page.width-106,34,{fit:[58,58]});
  }
  doc.font(fontPath).fillColor('#073d34').fontSize(16).text(t.bankTitle,112,43,{width:doc.page.width-224,align:'center'});
  doc.moveDown(0.2);
  doc.fontSize(18).text(t.title,{align:'center'});
  doc.moveDown(0.45);
  const transferNumber=String(transfer.transfer_number||transfer.reference||transfer.id||'—');
  const ref=String(transfer.reference||transfer.id||'—');
  doc.fontSize(11).fillColor('#222').text(`${t.transfer} ${transferNumber}`,{align:'center'});
  doc.moveDown(0.15).text(`${t.reference} ${ref}`,{align:'center'});
  doc.moveDown(1.2);
  const executionDate=new Date(transfer.completed_at||transfer.created_at).toLocaleString(t.locale,{timeZone:'UTC'});
  const amount=(Number(transfer.amount_cents)/100).toLocaleString(t.locale,{minimumFractionDigits:2,maximumFractionDigits:2});
  function section(title){
    doc.moveDown(0.8);
    doc.font(fontPath).fontSize(13).fillColor('#073d34').text(title,{underline:false});
    doc.moveDown(0.35);
  }
  function field(label,value){
    doc.font(fontPath).fontSize(10.5).fillColor('#222').text(label,{continued:false});
    doc.font(fontPath).fontSize(10.5).fillColor('#222').text(String(value||'—'),{indent:0});
    doc.moveDown(0.3);
  }
  field(t.date,executionDate);
  field(t.amount,`${amount} ${transfer.currency||'USD'}`);
  section(t.sender);
  field(t.holder,transfer.sender_name);
  field(t.account,transfer.sender_account_display);
  field(t.bank,transfer.sender_bank_name||'Banque Islamique de Développement');
  section(t.beneficiary);
  field(t.holder,transfer.beneficiary_name||transfer.beneficiary_full_name);
  field(t.account,transfer.beneficiary_account_display);
  field(t.bank,transfer.beneficiary_bank_name||'Banque Islamique de Développement');
  if(String(transfer.reason||'').trim()){
    section(t.reason);
    doc.font(fontPath).fontSize(10.5).fillColor('#222').text(String(transfer.reason),{width:500});
  }
  const verifyRef=encodeURIComponent(ref);
  const verificationUrl='https://bid-developpement.com/attestation-verification?ref='+verifyRef;
  try{
    const qr=await QRCode.toBuffer(verificationUrl,{width:110,margin:1});
    const qrY=Math.min(Math.max(doc.y+14,doc.page.height-150),doc.page.height-130);
    doc.image(qr,doc.page.width-145,qrY,{width:76});
    doc.font(fontPath).fontSize(8).fillColor('#42534c').text('Vérification en ligne',doc.page.width-165,qrY+78,{width:115,align:'center'});
  }catch(error){
    console.error('INTERNAL_TRANSFER_QR_FAILED',error);
  }
  doc.end();
  return finished;
}

function localizeTransferReason(value,lang){
  const raw=String(value||'').trim(); if(!raw) return '—';
  if(/achat\s+d[’']?oeuvres\s+d[’']?art/i.test(raw)||/achat\s+d[’']œuvres\s+d[’']art/i.test(raw))
    return lang==='en'?'Purchase of artworks':lang==='ar'?'شراء أعمال فنية':raw;
  return raw;
}
function localizeTransferCondition(value,lang){
  const raw=String(value||'').trim(); if(!raw) return '—';
  if(/TAFIN/i.test(raw)&&/contrat/i.test(raw)&&/(oeuvres|œuvres|oeuvre|œuvre)/i.test(raw))
    return lang==='en'?'THE CONTRACT MUST BE SIGNED BY TAFIN (INTERNATIONAL AND NATIONAL AFFAIRS TRIBUNAL) AT ITS HEADQUARTERS IN THE COUNTRY OF ORIGIN OF THE ARTWORKS.':lang==='ar'?'يجب توقيع العقد من قبل TAFIN (محكمة الشؤون الدولية والوطنية) في مقرها في بلد منشأ الأعمال الفنية.':raw;
  return raw;
}
function localizeTransferStatus(value,lang){
  const v=String(value||'').toLowerCase();
  const labels={pending_verification:{fr:'En attente de vérification',en:'Awaiting verification',ar:'بانتظار التحقق'},verified:{fr:'Vérifié',en:'Verified',ar:'تم التحقق'},processing:{fr:'En cours de traitement',en:'Processing',ar:'قيد المعالجة'},completed:{fr:'Terminé',en:'Completed',ar:'مكتمل'},failed:{fr:'Échoué',en:'Failed',ar:'فشل'}};
  return labels[v]?.[lang]||String(value||'—');
}

// Les logos de banque doivent être des fichiers locaux validés par une liste
// blanche. Aucun logo BID n'est utilisé comme repli pour une autre banque.
const BANK_LOGO_FILES={
  'attijariwafa bank':'attijariwafa-bank.png',
  'bank of africa':'bank-of-africa.png',
  'afriland first bank':'afriland-first-bank.png',
  'bicec':'bicec.png',
  'bnp paribas':'bnp-paribas.png',
  'societe generale':'societe-generale.png',
  'emirates nbd':'emirates-nbd.png',
  'first abu dhabi bank':'first-abu-dhabi-bank.png',
  'royal bank of canada (rbc)':'rbc.png',
  'royal bank of canada':'rbc.png',
  'rbc':'rbc.png',
  'bank of montreal (bmo)':'bmo.png',
  'bank of montreal':'bmo.png',
  'bmo':'bmo.png',
  'jpmorgan chase':'jpmorgan-chase.png',
  'ubs':'ubs.svg',
  'bank of america':'bank-of-america.png',
  'bank leumi':'bank-leumi.png',
  'bank hapoalim':'bank-hapoalim.png',
  'hsbc uk':'hsbc-uk.png',
  'barclays':'barclays.png',
  'cayman national bank':'cayman-national-bank.png',
  'butterfield bank (cayman)':'butterfield-cayman.png',
  'saudi national bank':'saudi-national-bank.png',
  'al rajhi bank':'al-rajhi-bank.png',
  'zkb':'zkb.svg',
  'zurcher kantonalbank':'zkb.svg',
  'qatar national bank (qnb)':'qatar-national-bank.png',
  'commercial bank of qatar':'commercial-bank-qatar.png',
};
function bankLogoDescriptor(bankName){
  const displayName=String(bankName||'').trim();
  const normalized=displayName.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const filename=BANK_LOGO_FILES[normalized]||null;
  const logoPath=filename?path.join(__dirname,'bank-logos',filename):null;
  const available=!!logoPath&&fs.existsSync(logoPath)&&fs.statSync(logoPath).isFile();
  const upper=displayName.toUpperCase();
  const monogram=/ROYAL BANK OF CANADA|\bRBC\b/.test(upper)?'RBC':
    /BANK OF MONTREAL|\bBMO\b/.test(upper)?'BMO':
    displayName.split(/\s+/).filter(Boolean).slice(0,2).map(word=>word[0]).join('').toUpperCase()||'BANK';
  return {name:displayName||'Banque non identifiée',logoUrl:available?'/bank-logos/'+filename:null,logoPath:available?logoPath:null,monogram,fallback:!available};
}
function externalTransferIssuerBankName(transfer){
  const independent=!!transfer.source_independent_account_id;
  const saved=independent
    ?transfer.sender_bank_name||transfer.source_independent_bank_name
    :transfer.sender_bank_name;
  if(String(saved||'').trim())return String(saved).trim();
  const origin=String(independent
    ?transfer.sender_bank_country||transfer.source_independent_country
    :transfer.sender_bank_country||transfer.bank_origin_country||'').trim().toLowerCase();
  return /^(ae|uae)$/.test(origin)||/dubai|dubaï|emirates|émirats|united arab emirates|الإمارات/.test(origin)
    ?'Dubai Islamic Bank (DIB)':'Banque Islamique de Développement';
}
function drawBankLogoFallback(doc,descriptor,x,y){
  doc.save();
  doc.roundedRect(x,y,66,58,7).lineWidth(1).fillAndStroke('#f4f7f6','#cbd8d3');
  doc.fillColor('#52655e').font('Helvetica-Bold').fontSize(15).text(descriptor.monogram,x,y+20,{width:66,align:'center',lineBreak:false});
  doc.restore();
}
function drawBankLogo(doc,descriptor,x,y){
  if(descriptor.logoPath){
    try{doc.image(descriptor.logoPath,x,y,{fit:[66,58],align:'center',valign:'center'});return true;}
    catch(error){console.warn('BANK_LOGO_LOAD_FAILED',descriptor.name);}
  }
  drawBankLogoFallback(doc,descriptor,x,y);
  return false;
}
app.get('/bank-logos/:filename',(req,res)=>{
  const filename=path.basename(String(req.params.filename||''));
  if(!Object.values(BANK_LOGO_FILES).includes(filename))return res.sendStatus(404);
  const logoPath=path.join(__dirname,'bank-logos',filename);
  if(!fs.existsSync(logoPath)||!fs.statSync(logoPath).isFile())return res.sendStatus(404);
  res.set('Cache-Control','public, max-age=86400');
  return res.sendFile(logoPath);
});

async function generateExternalTransferPdf(transfer, sourceUser, lang='fr', options={}){
  const translations={
    fr:{bank:'Banque Islamique de Développement',title:'ATTESTATION DE VIREMENT',date:'Date',transfer:'Virement n°',reference:'Réf.',sourceReference:'Référence interne',senderSection:'ÉMETTEUR',beneficiarySection:'BÉNÉFICIAIRE',name:'Nom',displayName:'Nom affiché',country:'Pays',address:'Adresse',bankLabel:'Banque',bankUnknown:'Banque bénéficiaire non identifiée',logoFallback:'Logo indisponible — repère neutre',bic:'BIC / SWIFT',rib:'RIB',iban:'IBAN',amount:'Montant',status:'Statut du virement',pending:'En attente de justificatif',reason:'Motif',condition:'Condition du virement',verification:'Vérification en ligne',tracking:'Suivi personnalisé',footer:'Document valeur bancaire. Le QR code ouvre la page de vérification.'},
    en:{bank:'Islamic Development Bank',title:'TRANSFER CERTIFICATE',date:'Date',transfer:'Transfer no.',reference:'Reference',sourceReference:'Internal reference',senderSection:'SENDER',beneficiarySection:'BENEFICIARY',name:'Name',displayName:'Display name',country:'Country',address:'Address',bankLabel:'Bank',bankUnknown:'Beneficiary bank not identified',logoFallback:'Logo unavailable — neutral mark',bic:'BIC / SWIFT',rib:'RIB',iban:'IBAN',amount:'Amount',status:'Transfer status',pending:'Awaiting supporting documents',reason:'Reason',condition:'Transfer conditions',verification:'Online verification',tracking:'Personalized tracking',footer:'document with  banking validity. The QR code opens the verification page.'},
    ar:{bank:'بنك التنمية الإسلامي',title:'شهادة تحويل',date:'التاريخ',transfer:'رقم التحويل',reference:'المرجع',sourceReference:'المرجع الداخلي',senderSection:'المرسِل',beneficiarySection:'المستفيد',name:'الاسم',displayName:'الاسم المعروض',country:'البلد',address:'العنوان',bankLabel:'البنك',bankUnknown:'بنك المستفيد غير محدد',logoFallback:'الشعار غير متاح — علامة محايدة',bic:'BIC / SWIFT',rib:'RIB',iban:'IBAN',amount:'المبلغ',status:'حالة التحويل',pending:'بانتظار المستندات الداعمة',reason:'السبب',condition:'شروط التحويل',verification:'التحقق عبر الإنترنت',tracking:'متابعة مخصصة',footer:'مستند تجريبي غير رسمي. يفتح رمز QR صفحة التحقق.'}
  };
  const t=translations[lang]||translations.fr;
  const independentSource=!!transfer.source_independent_account_id;
  const originCountry=String(independentSource?transfer.sender_bank_country||transfer.source_independent_country:transfer.sender_bank_country||transfer.bank_origin_country||sourceUser?.bank_country||'').trim().toLowerCase();
  const countryName=value=>{
    const v=String(value||'').trim(), k=v.toLowerCase();
    if(['ma','mar','maroc','morocco'].includes(k)) return lang==='en'?'Morocco':lang==='ar'?'المغرب':'Maroc';
    if(['ae','uae','united arab emirates','émirats arabes unis','emirates'].includes(k)) return lang==='en'?'United Arab Emirates':lang==='ar'?'الإمارات العربية المتحدة':'Émirats arabes unis';
    if(['cm','cameroun','cameroon'].includes(k)) return lang==='en'?'Cameroon':lang==='ar'?'الكاميرون':'Cameroun';
    return v||'—';
  };
  const isDubai=/^(ae|uae)$/.test(originCountry)||/dubai|dubaï|emirates|émirats|united arab emirates|الإمارات/.test(originCountry);
  const accent=isDubai?'#b28a45':'#087f68', pale=isDubai?'#f5efe3':'#e8f2ee';
  const issuerDefaults=isDubai?{bank:'Dubai Islamic Bank (DIB)',address:'Head Office Building 2, Al Maktoum Road, Opposite DNATA, Deira, P.O. Box 1080, Dubai, United Arab Emirates',bic:'DUIBAEAD',country:'Émirats arabes unis'}:{bank:'Banque Islamique de Développement',address:'10, Avenue du Développement, Casablanca, Maroc',bic:'ISLDMAMC',country:'Maroc'};
  const doc=new PDFDocument({size:'A4',margin:28});
  // Filigrane visible pour éviter toute confusion avec une attestation bancaire officielle.
  doc.save();
  doc.rotate(-32,{origin:[297,420]});
  doc.font('Helvetica-Bold').fontSize(34).fillColor('#a7b8b1').opacity(0.22)
    .text('DOCUMENT — VALEUR BANCAIRE',55,405,{width:600,align:'center',lineBreak:false});
  doc.restore();
  doc.opacity(1);
  const chunks=[]; doc.on('data',chunk=>chunks.push(chunk));
  const finished=new Promise((resolve,reject)=>{doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
  const fontPath=path.join(__dirname,'fonts','NotoSansArabic[wdth,wght].ttf');
  const orderNumber=transfer.order_number||'OV-'+String(transfer.id).padStart(8,'0');
  let verificationUrl;
  let trackingToken=null;
  let trackingUrl=null;
  let trackingQrBuffer=null;

  if(options.externalTracking===true){
    let qrTracking=db.prepare(
      "SELECT token FROM transfer_tracking WHERE transfer_type='external' AND transfer_id=?"
    ).get(Number(transfer.id));

    if(!qrTracking){
      const token=crypto.randomBytes(24).toString('hex');
      db.prepare(`INSERT INTO transfer_tracking
        (token,transfer_type,transfer_id,user_id,recipient_email,recipient_name,language,reference,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        token,'external',Number(transfer.id),Number(transfer.source_user_id)||null,
        '',String(transfer.beneficiary_name||'Client'),
        ['fr','en','ar'].includes(lang)?lang:'fr',
        'EXT-'+String(transfer.id).padStart(8,'0'),
        'En cours de traitement',now(),now()
      );
      qrTracking={token};
    }

    trackingToken=qrTracking.token;
    verificationUrl='https://bid-developpement.com/attestation-verification?token='+encodeURIComponent(qrTracking.token);
  }else{
    verificationUrl='https://bid-developpement.com/attestation-verification?ref='+encodeURIComponent(orderNumber);
  }
  const qrDataUrl=await QRCode.toDataURL(verificationUrl,{width:180,margin:1,errorCorrectionLevel:'H'});
  const qrBuffer=Buffer.from(qrDataUrl.replace(/^data:image\/png;base64/,''),'base64');
  if(options.externalTracking===true && independentSource && trackingToken){
    const trackingBank=externalTransferIssuerBankName(transfer);
    const trackingCountry=transfer.source_independent_country||transfer.sender_bank_country||'';
    const bankSlug=independentBankSlug(trackingCountry,trackingBank);
    const baseUrl=String(PUBLIC_BASE_URL||'https://bid-developpement.com').replace(/\/+$/,'');
    trackingUrl=baseUrl+'/suivi-virement/'+encodeURIComponent(trackingToken)+'?banque='+encodeURIComponent(bankSlug);
    const trackingDataUrl=await QRCode.toDataURL(trackingUrl,{width:180,margin:1,errorCorrectionLevel:'H'});
    trackingQrBuffer=Buffer.from(trackingDataUrl.replace(/^data:image\/png;base64/,''),'base64');
  }
  const amount=(Number(transfer.amount_cents||0)/100).toLocaleString(lang==='en'?'en-US':lang==='ar'?'ar':'fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+(transfer.currency||'USD');
  const date=transfer.created_at?new Date(transfer.created_at).toLocaleString(lang==='en'?'en-GB':lang==='ar'?'ar':'fr-FR'):'—';
  // Le pays du compte source prime sur les anciennes valeurs par défaut du virement.
  const issuerBank=externalTransferIssuerBankName(transfer);
  const issuerAddress=String(independentSource?transfer.sender_bank_address||transfer.source_independent_bank_address:transfer.sender_bank_address||issuerDefaults.address);
  const rawIssuerBic=String(independentSource?transfer.sender_bank_bic||'':transfer.sender_bank_bic||issuerDefaults.bic).trim().toUpperCase();
  const issuerBic=/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(rawIssuerBic)?rawIssuerBic:'—';
  const issuerCountry=String(independentSource?transfer.sender_bank_country||transfer.source_independent_country:transfer.sender_bank_country||transfer.bank_origin_country||issuerDefaults.country);
  const beneficiaryBank=String(transfer.bank_name||'').trim();
  const sourceLogo=bankLogoDescriptor(issuerBank);
  const senderDisplayName=String(independentSource?transfer.sender_display_name||transfer.source_independent_holder:transfer.sender_display_name||sourceUser?.name||sourceUser?.email||'—');
  const sourceName=String(independentSource?transfer.source_independent_holder:sourceUser?.name||sourceUser?.email||'—');
  const headerAddress=isDubai?'شارع المكتوم، بور سعيد، ديرة، ص.ب 1080، دبي، الإمارات العربية المتحدة':issuerAddress;
  const rtl=isDubai||lang==='ar';
  doc.font(fontPath).fillColor('#073d34');
  const sourceLogoLoaded=drawBankLogo(doc,sourceLogo,48,20);
  const sourceLogoLoadedRight=drawBankLogo(doc,sourceLogo,476,20);
  doc.font(fontPath).fontSize(7.5).fillColor('#073d34').text(issuerBank,8,81,{width:145,align:'center',lineBreak:false});
  doc.font(fontPath).fontSize(7.5).fillColor('#073d34').text(issuerBank,437,81,{width:145,align:'center',lineBreak:false});
  if(!sourceLogoLoaded)doc.font(fontPath).fontSize(6.5).fillColor('#697772').text(t.logoFallback,8,94,{width:145,align:'center',lineBreak:false});
  if(!sourceLogoLoadedRight)doc.font(fontPath).fontSize(6.5).fillColor('#697772').text(t.logoFallback,437,94,{width:145,align:'center',lineBreak:false});
  doc.moveTo(30,108).lineWidth(1.6).strokeColor(accent).stroke();
  doc.fontSize(21).fillColor('#073d34').text(t.title,35,126,{width:525,align:'center',lineBreak:false});
  doc.font(fontPath).fontSize(12).fillColor('#202725').text(t.transfer+' '+orderNumber,35,157,{width:525,align:'center',lineBreak:false});
  doc.font(fontPath).fontSize(12).fillColor('#202725').text(t.reference+' '+String(transfer.reference||transfer.reference_number||'00567'),35,180,{width:525,align:'center',lineBreak:false});
  doc.font(fontPath).fontSize(11).fillColor('#222').text(t.date+': '+date,285,207,{width:275,align:'right'});
  doc.moveTo(35,228).lineWidth(0.6).strokeColor('#cbd5d1').stroke();
  const left=35,right=310,w=250;
  function field(label,value,x,y){const labelText=label+':',val=String(value===undefined||value===null||value===''?'—':value),fsx=rtl?11:10;doc.font(fontPath).fontSize(fsx);const labelW=Math.min(doc.widthOfString(labelText)+7,92),valueW=w-labelW-7,lines=doc.heightOfString(val,{width:valueW,fontSize:fsx,lineGap:0}),h=Math.max(14,lines+2);doc.font('Helvetica-Bold').fontSize(fsx).fillColor('#4c5b55').text(labelText,x,y,{width:labelW,height:h,fontSize:fsx,lineGap:0});doc.font('Helvetica-Bold').fontSize(fsx).fillColor('#202725').text(val,x+labelW+7,y,{width:valueW,height:h,fontSize:fsx,lineGap:0});return y+h+3;}
  function block(title,fields,x,y){
    doc.font(lang==='ar'?fontPath:'Helvetica-Bold').fontSize(14).fillColor('#073d34').text(title,x,y,{width:w,lineBreak:false});
    y+=24;
    for(const pair of fields)y=field(pair[0],pair[1],x,y);
    return y+18;
  }
  let ly=242,ry=242;
  const senderFields=independentSource?[
    [t.name,sourceName],
    [t.displayName,senderDisplayName],
    [t.sourceReference,transfer.source_independent_reference],
    [t.bankLabel,issuerBank],
    [t.country,countryName(issuerCountry)],
    [t.address,issuerAddress],
    [t.bic,issuerBic],
  ]:[
    [t.name,sourceName],
    [t.displayName,senderDisplayName],
    [t.bankLabel,issuerBank],
    [t.country,countryName(issuerCountry)],
    [t.address,issuerAddress],
    [t.bic,issuerBic],
  ];
  ly=block(t.senderSection,senderFields,left,ly);
  ry=block(t.beneficiarySection,[[t.name,transfer.beneficiary_name],[t.iban,transfer.iban||transfer.account_no||'—'],[t.bic,transfer.bic||transfer.bank_bic||'—'],[t.bankLabel,transfer.bank_name||'—'],[t.country,countryName(transfer.beneficiary_country)]],right,ry);
  const statusY=Math.max(ly,ry)+18;
  doc.font(lang==='ar'?fontPath:'Helvetica-Bold').fontSize(14).fillColor('#073d34').text(t.status,45,statusY,{width:480});
  doc.font(fontPath).fontSize(13).fillColor('#075b45').text(t.pending,45,statusY+26,{width:480});
  const bottomY=statusY+66;
  doc.moveTo(35,bottomY).lineWidth(0.7).strokeColor('#9fc6c0').stroke();
  doc.font(fontPath).fontSize(11).fillColor('#073d34').text(t.reason+' :',45,bottomY+20,{width:245});
  doc.fontSize(10).fillColor('#27332e').text(localizeTransferReason(transfer.reason,lang),45,bottomY+40,{width:245});
  doc.fontSize(11).fillColor('#073d34').text(t.condition+' :',45,bottomY+70,{width:260});
  doc.fontSize(10).fillColor('#27332e').text(localizeTransferCondition(transfer.condition_text,lang),45,bottomY+88,{width:260});
  const qrX=450,qrY=bottomY+20,qrSize=82,qrLogoSize=22;
  doc.image(qrBuffer,qrX,qrY,{width:qrSize,height:qrSize});
  const qrLogoX=qrX+(qrSize-qrLogoSize)/2;
  const qrLogoY=qrY+(qrSize-qrLogoSize)/2;
  doc.save();
  doc.fillColor('#ffffff').rect(qrLogoX-2,qrLogoY-2,qrLogoSize+4,qrLogoSize+4).fill();
  doc.restore();
  if(sourceLogo.logoPath){
    doc.image(sourceLogo.logoPath,qrLogoX,qrLogoY,{fit:[qrLogoSize,qrLogoSize],align:'center',valign:'center'});
  }else{
    doc.save();
    doc.fillColor('#e8f2ee').rect(qrLogoX,qrLogoY,qrLogoSize,qrLogoSize).fill();
    doc.font(fontPath).fontSize(9).fillColor('#073d34').text(sourceLogo.monogram||'BANK',qrLogoX,qrLogoY+7,{width:qrLogoSize,align:'center',lineBreak:false});
    doc.restore();
  }
  doc.fontSize(7).fillColor('#555').text(t.verification,425,bottomY+106,{width:132,align:'center'});
  if(trackingQrBuffer && trackingUrl){
    const trackingX=345,trackingY=bottomY+20,trackingSize=65;
    doc.image(trackingQrBuffer,trackingX,trackingY,{width:trackingSize,height:trackingSize});
    doc.font(fontPath).fontSize(7).fillColor('#075b49')
      .text(t.tracking,325,bottomY+88,{width:105,align:'center'});
    doc.font('Helvetica').fontSize(5).fillColor('#33443e')
      .text(trackingUrl,315,bottomY+101,{width:125,align:'center',link:trackingUrl});
  }
  doc.moveTo(35,770).lineWidth(0.6).strokeColor('#9fc6c0').stroke();
  doc.fontSize(8).fillColor('#5c6964').text(t.footer,35,781,{width:525,align:'center'});
  doc.end(); return finished;
}
async function sendTransactionEmail({
  to,
  name,
  subject,
  title,
  message,
  amountCents,
  balanceCents,
  showBalance=true,
  language='fr'
}) {

  if (!smtpTransport) {
    console.log('Zoho SMTP non configuré : e-mail de transaction ignoré.');
    return;
  }

  const lang = ['fr','en','ar'].includes(language)
    ? language
    : 'fr';

  const direction = lang === 'ar' ? 'rtl' : 'ltr';

  const translations = {

    fr: {
      greeting: `Bonjour ${name},`,
      amount: 'Montant',
      balance: 'Solde après opération',
      notice: "Cette notification vous informe d'une nouvelle opération enregistrée sur votre compte."
    },

    en: {
      greeting: `Hello ${name},`,
      amount: 'Amount',
      balance: 'Balance after transaction',
      notice: 'This notification informs you of a new transaction recorded on your account.'
    },

    ar: {
      greeting: `مرحباً ${name}،`,
      amount: 'المبلغ',
      balance: 'الرصيد بعد العملية',
      notice: 'يُعلمك هذا الإشعار بوجود عملية جديدة مسجلة على حسابك.'
    }

  };

  const t = translations[lang];

  try {

    const amount =
      (Math.abs(amountCents) / 100).toFixed(2);

    const balance =
      (balanceCents / 100).toFixed(2);

    await sendApplicationEmail({

      from:
        'serviceclient@bid-developpement.com',

      to: [to],

      subject,

      html: `
        <div
          dir="${direction}"
          lang="${lang}"
          style="font-family:Arial,sans-serif;line-height:1.6"
        >

          <h2>Banque Islamique de Développement</h2>

          <p>${t.greeting}</p>

          <h3>${title}</h3>

          <p>${message}</p>

          <p>
            <strong>${t.amount} :</strong>
            ${amount} USD

            ${
              showBalance
                ? `<br><strong>${t.balance} :</strong> ${balance} USD`
                : ''
            }
          </p>

          <p>
            ${t.notice}
          </p>

        </div>
      `

    });

    console.log(
      'Notification transaction envoyée à:',
      to
    );

  } catch(error) {

    console.error(
      'Erreur notification transaction:',
      error
    );

  }
}
function createTransferTracking({type,transferId,userId,email,name,language,reference,status='En cours de traitement'}){
 if(!['internal','external','incoming'].includes(type)||!Number.isInteger(Number(transferId))||Number(transferId)<1)return null;
 let row=db.prepare('SELECT * FROM transfer_tracking WHERE transfer_type=? AND transfer_id=?').get(type,Number(transferId));if(row)return row;
 const result=db.prepare('INSERT INTO transfer_tracking(token,transfer_type,transfer_id,user_id,recipient_email,recipient_name,language,reference,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(crypto.randomBytes(24).toString('hex'),type,Number(transferId),Number(userId)||null,String(email||'').trim().toLowerCase(),String(name||'Client'),['fr','en','ar'].includes(language)?language:'fr',String(reference||''),status,now(),now());
 row=db.prepare('SELECT * FROM transfer_tracking WHERE id=?').get(result.lastInsertRowid);
 if(row.recipient_email&&smtpTransport){const url=PUBLIC_BASE_URL+'/suivi-virement/'+encodeURIComponent(row.token);const m={fr:{subject:'Lien de suivi de démonstration',title:'Suivi du virement — démonstration',body:'Un suivi de démonstration a été créé pour la référence '+(row.reference||row.transfer_id)+'. <a href="'+url+'">Ouvrir le suivi</a>. La progression affichée ne confirme pas l’exécution d’un virement bancaire.'},en:{subject:'transfer tracking link',title:'Transfer tracking',body:'A tracking page was created for reference '+(row.reference||row.transfer_id)+'. <a href="'+url+'">Open tracking</a>. Displayed progress does not confirm that a bank transfer was executed.'},ar:{subject:'رابط متابعة تجريبي للتحويل',title:'متابعة التحويل — عرض تجريبي',body:'تم إنشاء متابعة تجريبية للمرجع '+(row.reference||row.transfer_id)+'. <a href="'+url+'">فتح المتابعة</a>. التقدم محاكاة ولا يؤكد تحويلاً مصرفياً حقيقياً.'}}[row.language];sendTransactionEmail({to:row.recipient_email,name:row.recipient_name,subject:m.subject,title:m.title,message:m.body,amountCents:0,balanceCents:0,showBalance:false,language:row.language});}
 return row;
}
function trackingProgress(row){if(!row.opened_at)return 0;const nowMs=Date.now(),paused=Number(row.paused_total_ms||0)+(row.paused_at?Math.max(0,nowMs-new Date(row.paused_at).getTime()):0);if(Number(row.released_85)===1&&row.released_at){const released=new Date(row.released_at).getTime();return Math.min(100,85+Math.floor(Math.max(0,nowMs-released-paused)/(3*60*60*1000))*5);}const start=new Date(row.opened_at).getTime();if(!Number.isFinite(start))return 0;return Math.min(85,Math.floor(Math.max(0,nowMs-start-paused)/(3*60*60*1000))*5);}
function notifyTrackingStatus(row,status){
  if(!row||!row.recipient_email||!smtpTransport)return;
  const lang=['fr','en','ar'].includes(row.language)?row.language:'fr';
  const labels={
    fr:{pending_verification:'En attente de vérification',verified:'Vérifié',processing:'En cours de traitement',completed:'Terminé',failed:'Échec',cancelled:'Annulé',available:'Disponible',paused:'En pause',in_progress:'En cours'},
    en:{pending_verification:'Awaiting verification',verified:'Verified',processing:'Processing',completed:'Completed',failed:'Failed',cancelled:'Cancelled',available:'Available',paused:'Paused',in_progress:'In progress'},
    ar:{pending_verification:'بانتظار التحقق',verified:'تم التحقق',processing:'قيد المعالجة',completed:'مكتمل',failed:'فشل',cancelled:'ملغى',available:'متاح',paused:'متوقف مؤقتاً',in_progress:'قيد التنفيذ'}
  };
  const rawStatus=String(status||'').slice(0,120);
  const safeStatus=(labels[lang][rawStatus]||rawStatus).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const reference=String(row.reference||row.transfer_id||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const cancelled=rawStatus==='cancelled';
  const messages={
    fr:{subject:cancelled?'Virement annulé — suivi':'Mise à jour du suivi',title:cancelled?'Virement annulé':'Mise à jour du suivi',body:cancelled?'Le virement'+reference+' a été annulé. Statut : <strong>'+safeStatus+'</strong>':'Le statut du suivi'+reference+' a été mis à jour : <strong>'+safeStatus+'</strong>'},
    en:{subject:cancelled?'Transfer cancelled —  tracking':'tracking update',title:cancelled?'Transfer cancelled':'Tracking update',body:cancelled?'transfer '+reference+' has been cancelled. Status: <strong>'+safeStatus+'</strong>.':'The tracking status for '+reference+' changed to <strong>'+safeStatus+'</strong>.'},
    ar:{subject:cancelled?'إلغاء التحويل — متابعة تجريبية':'تحديث المتابعة التجريبية',title:cancelled?'تم إلغاء التحويل':'تحديث المتابعة',body:cancelled?'تم إلغاء التحويل التجريبي '+reference+'. الحالة: <strong>'+safeStatus+'</strong>':'تم تحديث حالة المتابعة التجريبية '+reference+' إلى <strong>'+safeStatus+'</strong>'}
  }[lang];
  sendTransactionEmail({to:row.recipient_email,name:row.recipient_name,subject:messages.subject,title:messages.title,message:messages.body,amountCents:0,balanceCents:0,showBalance:false,language:lang});
}
function auth(req,res,next){if(!req.session.uid)return res.status(401).json({error:'AUTH_REQUIRED'});next()}
function accountNumber(id){
  const row = db.prepare(`
    SELECT account_no
    FROM users
    WHERE id=?
  `).get(id);

  return String(row?.account_no || '').trim();
}

function generateAccountNumber(id){
  return 'BID' + String(id).padStart(10, '0');
}
function parseCents(value){
  const n=Number(value);

  if(!Number.isFinite(n)){
    return NaN;
  }

  return Math.round(n*100);
}
function generateIban(country, bban){

  const ibanLetters = {

    A:10,
    B:11,
    C:12,
    D:13,
    E:14,
    F:15,
    G:16,
    H:17,
    I:18,
    J:19,
    K:20,
    L:21,
    M:22,
    N:23,
    O:24,
    P:25,
    Q:26,
    R:27,
    S:28,
    T:29,
    U:30,
    V:31,
    W:32,
    X:33,
    Y:34,
    Z:35

  };


  const rearranged =
    bban +
    ibanLetters[country[0]] +
ibanLetters[country[1]] +
'00';

  let remainder = 0;

  for(const digit of rearranged){

    remainder =
      (remainder * 10 +
       Number(digit)) % 97;

  }


  const checkDigits =
    String(98 - remainder)
      .padStart(2,'0');


  return country +
         checkDigits +
         bban;

}
function generateRibData(userId, country = 'MA'){

  const id = Number(userId);

  /*
    Coordonnées générées pour les tests, sans validité bancaire.
    MA = Maroc ; AE = Émirats arabes unis.
    Elles ne prouvent pas l'existence d'un compte bancaire réel.
  */

  if(country === 'AE'){

    /*
      Émirats arabes unis

      IBAN :
      AE + 2 chiffres de contrôle
      + 3 chiffres banque
      + 16 chiffres compte
    */

    const bankCode = '999';

    const accountHash =
      crypto
        .createHash('sha256')
        .update(`BID-AE-${id}`)
        .digest('hex');

    const accountCore =
      (BigInt('0x' + accountHash.slice(0, 16)) % 10000000000000000n)
        .toString()
        .padStart(16, '0');

    const bban =
      bankCode +
      accountCore;

    const iban =
      generateIban('AE', bban);

    const bic =
      'VBDMAEAD';

    return {

      country:'AE',

      bank_code:bankCode,

      branch_code:'000',

      rib_account_number:accountCore,

      rib_key:'',

      iban:iban,

      bic:bic

    };

  }


  /*
    MAROC

    RIB marocain :
    3 chiffres banque
    + 3 chiffres agence
    + 16 chiffres compte
    + 2 chiffres clé RIB
  */

  const bankCode = '022';

const branchCode = '450';

const accountHash =
  crypto
    .createHash('sha256')
    .update(`BID-MA-${id}`)
    .digest('hex');

const accountCore =
  String(
    BigInt('0x' + accountHash.slice(0, 16)) %
    10000000000000000n
  ).padStart(16, '0');

/*
  Calcul de la clé RIB
  2 chiffres
*/

const ribBase =
  bankCode +
  branchCode +
  accountCore;

const ribKey =
  String(
    97 -
    Number(
      BigInt(ribBase) % 97n
    )
  ).padStart(2, '0');


  const rib =
    bankCode +
    branchCode +
    accountCore +
    ribKey;


  /*
    IBAN marocain :
    MA + clé IBAN + RIB
  */

  const iban = generateIban('MA', rib);

const bic =
  'ISLDMAMC';

  return {

    country:'MA',

    bank_code:bankCode,

    branch_code:branchCode,

    rib_account_number:accountCore,

    rib_key:ribKey,

    full_rib:rib,

    iban:iban,

    bic:bic

  };
}
function saveRibData(userId, country = 'MA'){

  const rib = generateRibData(
    userId,
    country
  );

  db.prepare(`
    UPDATE users
    SET
      bank_code=?,
      branch_code=?,
      rib_account_number=?,
      rib_key=?,
      iban=?,
      bic=?
    WHERE id=?
  `).run(
    rib.bank_code,
    rib.branch_code,
    rib.rib_account_number,
    rib.rib_key,
    rib.iban,
    rib.bic,
    userId
  );

  return rib;
}
app.get('/health',(req,res)=>res.json({ok:true,currency:'USD'}));

app.post('/api/register',(req,res)=>{
  const firstName =
    String(req.body.firstName || '').trim();

  const lastName =
    String(req.body.lastName || '').trim();

  const name =
    `${firstName} ${lastName}`.trim();

  const email =
  String(req.body.email || '')
    .trim()
    .toLowerCase();

const pass =
  String(req.body.password || '');

  const bankCountry =
    String(req.body.bankCountry || 'MA').trim().toUpperCase() === 'AE'
      ? 'AE'
      : 'MA';

if(
  !firstName ||
  !lastName ||
  name.length < 2 ||
  !email.includes('@') ||
  pass.length < 8 ||
  !req.body.notificationMethod
){
  return res.status(400).json({
    error:'INVALID_FIELDS'
  });
}

try{

  const r =
    db.prepare(`
      INSERT INTO users
      (
        name,
        email,
        password_hash,
        balance_cents,
        created_at,
        active,
        bank_country,

        first_name,
        last_name,
        birth_date,
        birth_place,
        nationality,
        gender,
        marital_status,

        phone,
        address,
        city,
        country,

        id_type,
        id_number,
        id_issue_date,
        id_expiry_date,
        id_country,

        profession,
employer,
business_sector,
monthly_income_cents,
income_source,

account_type,
account_currency,
notification_method,
notification_language
      )
      VALUES
      (
        ?,
        ?,
        ?,
        ?,
        ?,
        1,
        ?,

        ?,
        ?,
        ?,
        ?,
        ?,
        ?,
        ?,

        ?,
        ?,
        ?,
        ?,

        ?,
        ?,
        ?,
        ?,
        ?,

        ?,
        ?,
        ?,
        ?,
        ?,

      ?,
?,
?,
?
      )
    `)
    .run(

      name,
      email,
      hash(pass),
      0,
      now(),
      bankCountry,

      firstName,
      lastName,
      String(req.body.birthDate || ''),
      String(req.body.birthPlace || '').trim(),
      String(req.body.nationality || '').trim(),
      String(req.body.gender || ''),
      String(req.body.maritalStatus || ''),

      String(req.body.phone || '').trim(),
      String(req.body.address || '').trim(),
      String(req.body.city || '').trim(),
      String(req.body.country || '').trim(),

      String(req.body.idType || ''),
      String(req.body.idNumber || '').trim(),
      String(req.body.idIssueDate || ''),
      String(req.body.idExpiryDate || ''),
      String(req.body.idCountry || '').trim(),

      String(req.body.profession || '').trim(),
      String(req.body.employer || '').trim(),
      String(req.body.businessSector || '').trim(),

      Math.round(
        Number(req.body.monthlyIncome || 0) * 100
      ),

      String(req.body.incomeSource || '').trim(),

    String(req.body.accountType || ''),
String(req.body.accountCurrency || 'USD'),
String(req.body.notificationMethod || ''),
String(req.body.notificationLanguage || 'fr')
    );

    const userId = Number(r.lastInsertRowid);

db.prepare(`
  UPDATE users
  SET account_no=?
  WHERE id=? AND (account_no IS NULL OR account_no='')
`).run(generateAccountNumber(userId), userId);


const rib =
  saveRibData(
    userId,
    bankCountry
  );

regenerateSession(req, sessionError => {
  if (sessionError) {
    console.error('REGISTER_SESSION_FAILED', sessionError);
    return res.status(500).json({error:'SESSION_CREATE_FAILED'});
  }

  req.session.uid = userId;
  req.session.save(saveError => {
    if (saveError) {
      console.error('REGISTER_SESSION_SAVE_FAILED', saveError);
      return res.status(500).json({error:'SESSION_SAVE_FAILED'});
    }

    res.json({
      ok:true,
      id:userId,
      account_no:accountNumber(userId),
      rib:{
        bank_code:rib.bank_code,
        branch_code:rib.branch_code,
        account_number:rib.rib_account_number,
        rib_key:rib.rib_key,
        iban:rib.iban,
        bic:rib.bic
      }
    });
  });
});

  }catch(e){

    console.error(e);

    if(
      String(e.message || '')
        .includes('UNIQUE constraint failed: users.email')
    ){
      return res.status(409).json({
        error:'EMAIL_EXISTS'
      });
    }

    res.status(500).json({
      error:'CREATE_USER_FAILED'
    });

  }

});

app.post('/api/login',(req,res)=>{
 const email=String(req.body.email||'').trim().toLowerCase();
 const u=db.prepare('SELECT * FROM users WHERE email=?').get(email);
if(!u||u.password_hash!==hash(String(req.body.password||'')))
  return res.status(401).json({error:'INVALID_LOGIN'});

if(u.active===0)
  return res.status(403).json({error:'ACCOUNT_DISABLED'});
 regenerateSession(req, err => {
  if (err) {
    console.error('CLIENT_SESSION_REGENERATE_FAILED', err);
    return res.status(500).json({error:'SESSION_CREATE_FAILED'});
  }
  req.session.uid=u.id;
  req.session.save(saveError => {
    if (saveError) {
      console.error('CLIENT_SESSION_SAVE_FAILED', saveError);
      return res.status(500).json({error:'SESSION_SAVE_FAILED'});
    }
    res.json({ok:true});
  });
 });
});
app.post('/api/logout',(req,res)=>{
 delete req.session.uid;
 req.session.save(err=>{
  if(err)return res.status(500).json({error:'LOGOUT_FAILED'});
  res.json({ok:true});
 });
});

app.post('/api/client/change-password',auth,(req,res)=>{
  const currentPassword=String(req.body.currentPassword||'');
  const newPassword=String(req.body.newPassword||'');
  const confirmPassword=String(req.body.confirmPassword||'');

  if(!currentPassword || !newPassword || !confirmPassword)
    return res.status(400).json({error:'PASSWORD_FIELDS_REQUIRED'});

  if(newPassword.length < 10 || newPassword.length > 256)
    return res.status(400).json({error:'PASSWORD_TOO_SHORT'});

  if(newPassword !== confirmPassword)
    return res.status(400).json({error:'PASSWORD_MISMATCH'});

  if(newPassword === currentPassword)
    return res.status(400).json({error:'PASSWORD_UNCHANGED'});

  const user=db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.session.uid);
  if(!user)
    return res.status(404).json({error:'USER_NOT_FOUND'});

  if(user.password_hash !== hash(currentPassword))
    return res.status(401).json({error:'WRONG_CURRENT_PASSWORD'});

  db.prepare('UPDATE users SET password_hash=? WHERE id=?')
    .run(hash(newPassword),req.session.uid);

  return res.json({ok:true});
});



app.get('/api/transactions',auth,(req,res)=>res.json(db.prepare('SELECT * FROM transactions WHERE user_id=? ORDER BY id DESC').all(req.session.uid)));
app.get('/api/beneficiaries',auth,(req,res)=>res.json(db.prepare('SELECT * FROM beneficiaries WHERE user_id=? ORDER BY id DESC').all(req.session.uid)));
// ===============================
// VIREMENTS ENTRANTS 
// ===============================
app.get('/api/incoming-transfers',auth,(req,res)=>{
  const rows=db.prepare(`
    SELECT
      id,
      sender_name,
      reference,
      amount_cents,
      condition_type,
      condition_text,
      status,
      created_at,
      validated_at
    FROM incoming_transfers
    WHERE user_id=?
    ORDER BY id DESC
  `).all(req.session.uid);
res.json(rows.map(row=>({...row})));
});

 app.post('/api/beneficiaries',auth,(req,res)=>{
  const name=String(req.body.name||'').trim();
  const account_no=String(req.body.account_no||'').trim();

  if(!name||!account_no){
    return res.status(400).json({
      error:'INVALID_FIELDS'
    });
  }

  const r=db.prepare(
    'INSERT INTO beneficiaries(user_id,name,account_no) VALUES(?,?,?)'
  ).run(
    req.session.uid,
    name,
    account_no
  );

  res.json({
    id:r.lastInsertRowid
  });
});

app.post('/api/account-transfer',auth,(req,res)=>{
  try{

    const amountCents=parseCents(req.body.amount);
    const creditAccount=String(req.body.creditAccount||'').trim();

    if(!Number.isFinite(amountCents)||amountCents<=0){
      return res.status(400).json({
        error:'INVALID_AMOUNT'
      });
    }

    if(!creditAccount){
      return res.status(400).json({
        error:'CREDIT_ACCOUNT_REQUIRED'
      });
    }

    const sender=db.prepare(`
      SELECT
        id,
        name,
        email,
        phone,
        iban,
        rib_account_number,
        balance_cents
      FROM users
      WHERE id=?
    `).get(req.session.uid);

    if(!sender){
      return res.status(401).json({
        error:'AUTH_REQUIRED'
      });
    }

    const beneficiaryUser=db.prepare(`
      SELECT
        id,
        name,
        email,
        phone,
        iban,
        rib_account_number,
        balance_cents,
        notification_method,
        notification_language
      FROM users
      WHERE
        iban=?
        OR rib_account_number=?
    `).get(
      creditAccount,
      creditAccount
    );

    if(!beneficiaryUser){
      return res.status(404).json({
        error:'BENEFICIARY_ACCOUNT_NOT_FOUND'
      });
    }

    if(beneficiaryUser.id===sender.id){
      return res.status(400).json({
        error:'SELF_TRANSFER_NOT_ALLOWED'
      });
    }

    if(sender.balance_cents<amountCents){
      return res.status(400).json({
        error:'INSUFFICIENT_BALANCE'
      });
    }

    const reference=
      'CT-' +
      Date.now().toString().slice(-8) +
      '-' +
      Math.floor(1000+Math.random()*9000);

    const conditionText=
      'Le virement compte à compte reste en attente jusqu’à sa validation par la Banque Islamique de Développement. ' +
      'Les fonds ne seront débités du compte émetteur et crédités sur le compte bénéficiaire qu’après validation.';

    const result=db.prepare(`
      INSERT INTO internal_transfers(
        reference,
        sender_user_id,
        beneficiary_user_id,
        beneficiary_name,
        amount_cents,
        currency,
        condition_text,
        status,
        created_at
      )
      VALUES(?,?,?,?,?,?,?,?,?)
    `).run(
      reference,
      sender.id,
      beneficiaryUser.id,
      beneficiaryUser.name,
      amountCents,
      'USD',
      conditionText,
      'pending',
      new Date().toISOString()
    );

    createTransferTracking({type:'internal',transferId:Number(result.lastInsertRowid),userId:beneficiaryUser.id,email:beneficiaryUser.email,name:beneficiaryUser.name,language:beneficiaryUser.notification_language,reference,status:'En cours de traitement'});
    res.json({
      ok:true,
      id:result.lastInsertRowid,
      reference,
      status:'pending'
    });

  }catch(error){

    console.error(
      'Erreur création virement compte à compte:',
      error
    );

    res.status(500).json({
      error:'ACCOUNT_TRANSFER_CREATE_FAILED'
    });

  }
});

app.post('/api/transfer',auth,(req,res)=>{
  try{

    const amountCents=parseCents(req.body.amount);
    const beneficiaryId=Number(req.body.beneficiaryId);

    if(!Number.isFinite(amountCents)||amountCents<=0){
      return res.status(400).json({
        error:'INVALID_AMOUNT'
      });
    }

    if(!Number.isInteger(beneficiaryId)||beneficiaryId<=0){
      return res.status(400).json({
        error:'INVALID_BENEFICIARY'
      });
    }

    const beneficiary=db.prepare(`
      SELECT
        b.id,
        b.name,
        b.account_no
      FROM beneficiaries b
      WHERE b.id=?
        AND b.user_id=?
    `).get(
      beneficiaryId,
      req.session.uid
    );

    if(!beneficiary){
      return res.status(404).json({
        error:'BENEFICIARY_NOT_FOUND'
      });
    }

    /*
     * Le bénéficiaire est recherché dans les comptes clients
     * à partir du numéro de compte enregistré.
     */
    const beneficiaryUser=db.prepare(`
      SELECT
        id,
        name,
        email,
        phone,
        iban,
        rib_account_number,
        balance_cents,
        notification_method,
        notification_language
      FROM users
      WHERE
        iban=?
        OR rib_account_number=?
    `).get(
      beneficiary.account_no,
      beneficiary.account_no
    );

    if(!beneficiaryUser){
      return res.status(404).json({
        error:'BENEFICIARY_ACCOUNT_NOT_FOUND'
      });
    }

    if(beneficiaryUser.id===req.session.uid){
      return res.status(400).json({
        error:'SELF_TRANSFER_NOT_ALLOWED'
      });
    }

    const sender=db.prepare(`
      SELECT
        id,
        name,
        email,
        phone,
        balance_cents
      FROM users
      WHERE id=?
    `).get(req.session.uid);

    if(!sender){
      return res.status(401).json({
        error:'AUTH_REQUIRED'
      });
    }

    if(sender.balance_cents<amountCents){
      return res.status(400).json({
        error:'INSUFFICIENT_BALANCE'
      });
    }

    /*
     * Référence unique du virement.
     */
    const reference=
      'VT-' +
      Date.now().toString().slice(-8) +
      '-' +
      Math.floor(1000+Math.random()*9000);

    const conditionText=
      'Le virement reste en attente jusqu’à sa validation par la Banque Islamique de Développement. ' +
      'Les fonds ne seront débités du compte émetteur et crédités sur le compte bénéficiaire ' +
      'qu’après validation.';

    const result=db.prepare(`
      INSERT INTO internal_transfers(
        reference,
        sender_user_id,
        beneficiary_user_id,
        beneficiary_name,
        amount_cents,
        currency,
        condition_text,
        status,
        created_at
      )
      VALUES(?,?,?,?,?,?,?,?,?)
    `).run(
      reference,
      sender.id,
      beneficiaryUser.id,
      beneficiaryUser.name,
      amountCents,
      'USD',
      conditionText,
      'pending',
      now()
    );

    /*
     * Notification du bénéficiaire.
     * Aucun crédit n'est encore effectué.
     */
    const notificationMethod=
      String(beneficiaryUser.notification_method||'email')
        .trim()
        .toLowerCase();

    const amountText=
      (amountCents/100).toFixed(2);

    const notificationMessage=
      'Un virement interne de ' +
      sender.name +
      ' d’un montant de ' +
      amountText +
      ' USD est actuellement en attente sur votre compte. ' +
      'Référence : ' +
      reference +
      '. ' +
      conditionText;

    if(
      notificationMethod==='sms' &&
      beneficiaryUser.phone
    ){

      sendInfobipSms({
        to:beneficiaryUser.phone,
        text:
          'Banque Islamique de Développement : ' +
          notificationMessage
      }).catch(error=>{
        console.error(
          'Erreur notification SMS virement interne:',
          error
        );
      });

    }else if(
      notificationMethod==='email' &&
      beneficiaryUser.email
    ){

      sendTransactionEmail({
        to:beneficiaryUser.email,
        name:beneficiaryUser.name,
        subject:'Virement interne en attente — '+reference,
        title:'Virement interne en attente',
        message:
          notificationMessage +
          '<br><br><strong>Référence :</strong> ' +
          reference,
        amountCents:amountCents,
        balanceCents:beneficiaryUser.balance_cents,
        showBalance:false,
        language:beneficiaryUser.notification_language||'fr'
      });

    }

    createTransferTracking({type:'internal',transferId:Number(result.lastInsertRowid),userId:beneficiaryUser.id,email:beneficiaryUser.email,name:beneficiaryUser.name,language:beneficiaryUser.notification_language,reference,status:'En cours de traitement'});
    res.json({
      ok:true,
      id:result.lastInsertRowid,
      reference,
      status:'pending'
    });

  }catch(error){

    console.error(
      'Erreur création virement interne:',
      error
    );

    res.status(500).json({
      error:'INTERNAL_TRANSFER_CREATE_FAILED'
    });

  }
});

// ===============================
// ADMIN — VIREMENTS INTERNES
// ===============================

app.delete('/api/admin/internal-transfers/:id',adminAuth,(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:'INVALID_TRANSFER_ID'});
  try{
    const result=db.prepare('DELETE FROM internal_transfers WHERE id=?').run(id);
    if(!result.changes) return res.status(404).json({error:'INTERNAL_TRANSFER_NOT_FOUND'});
    return res.json({ok:true,deleted:true});
  }catch(e){
    console.error('ADMIN_INTERNAL_TRANSFER_DELETE_FAILED',e);
    return res.status(500).json({error:'ADMIN_INTERNAL_TRANSFER_DELETE_FAILED'});
  }
});

app.get('/api/admin/internal-transfers',adminAuth,(req,res)=>{
  try{

    const rows=db.prepare(`
      SELECT
        it.*,
        su.name AS sender_name,
        su.email AS sender_email,
        su.phone AS sender_phone,
        su.account_no AS sender_account_no,
        su.rib_account_number AS sender_rib,
        su.iban AS sender_iban,
        su.bic AS sender_bic,
        su.bank_country AS sender_bank_country,
        bu.name AS beneficiary_full_name,
        bu.email AS beneficiary_email,
        bu.phone AS beneficiary_phone,
        bu.account_no AS beneficiary_account_no,
        bu.rib_account_number AS beneficiary_rib,
        bu.iban AS beneficiary_iban,
        bu.bic AS beneficiary_bic,
        bu.bank_country AS beneficiary_bank_country,
        bu.notification_method AS notification_method,
        bu.notification_language AS notification_language,
        'Banque Islamique de Développement' AS bank_name,
        '10, Avenue du Développement, Casablanca, Maroc' AS bank_address,
        'ISLDMAMC' AS bank_bic
      FROM internal_transfers it
      LEFT JOIN users su ON su.id=it.sender_user_id
      LEFT JOIN users bu ON bu.id=it.beneficiary_user_id
      ORDER BY it.id DESC
    `).all();

    res.json(rows);

  }catch(error){

    console.error(
      'Erreur chargement virements internes admin:',
      error
    );

    res.status(500).json({
      error:'ADMIN_INTERNAL_TRANSFERS_LOAD_FAILED'
    });

  }
});

function prepareInternalTransferAttestation(transfer){
  if(transfer.status!=='completed'){
    return {error:'INTERNAL_TRANSFER_NOT_COMPLETED'};
  }

  const completedAt=transfer.completed_at ? new Date(transfer.completed_at) : null;
  const amountCents=Number(transfer.amount_cents);
  const currency=String(transfer.currency||'').trim();
  const firstAccountValue=(...values)=>values
    .map(value=>String(value||'').trim())
    .find(Boolean)||'';
  const prepared={
    ...transfer,
    sender_name:String(transfer.sender_name||'').trim(),
    reference:String(transfer.reference||'').trim(),
    beneficiary_name:String(
      transfer.beneficiary_full_name||transfer.beneficiary_name||''
    ).trim(),
    sender_account_display:firstAccountValue(
      transfer.sender_account_no,transfer.sender_iban,transfer.sender_rib
    ),
    beneficiary_account_display:firstAccountValue(
      transfer.beneficiary_account_no,transfer.beneficiary_iban,transfer.beneficiary_rib
    )
  };

  if(!completedAt || Number.isNaN(completedAt.getTime()) ||
     !String(transfer.reference||'').trim() ||
     !Number.isSafeInteger(amountCents) || amountCents<=0 ||
     !currency || !prepared.sender_name || !prepared.beneficiary_name ||
     !prepared.sender_account_display || !prepared.beneficiary_account_display){
    return {error:'INTERNAL_TRANSFER_ATTESTATION_DATA_INCOMPLETE'};
  }

  prepared.completed_at=completedAt.toISOString();
  prepared.amount_cents=amountCents;
  prepared.currency=currency;
  prepared.reason=String(transfer.reason||'').trim();
  return {transfer:prepared};
}

app.get('/api/admin/internal-transfers/:id/pdf',adminAuth,async(req,res)=>{

  try{

    const id=Number(req.params.id);

    if(!Number.isInteger(id) || id<=0){
      return res.status(400).json({
        error:'INVALID_TRANSFER_ID'
      });
    }

    const transfer=db.prepare(`
      SELECT
        it.*,
        su.name AS sender_name,
        su.account_no AS sender_account_no,
        su.iban AS sender_iban,
        su.rib_account_number AS sender_rib,
        bu.name AS beneficiary_full_name,
        bu.account_no AS beneficiary_account_no,
        bu.iban AS beneficiary_iban,
        bu.rib_account_number AS beneficiary_rib
      FROM internal_transfers it
      LEFT JOIN users su
        ON su.id=it.sender_user_id
      LEFT JOIN users bu
        ON bu.id=it.beneficiary_user_id
      WHERE it.id=?
    `).get(id);

    if(!transfer){
      return res.status(404).json({
        error:'INTERNAL_TRANSFER_NOT_FOUND'
      });
    }

    const attestation=prepareInternalTransferAttestation(transfer);
    if(attestation.error){
      return res.status(409).json({
        error:attestation.error
      });
    }

    const attestationTransfer=attestation.transfer;

    const pdfLang=['fr','en','ar'].includes(req.query.lang) ? req.query.lang : 'fr';
    const internalPdfTransfer={
      ...attestationTransfer,
      order_number:attestationTransfer.reference,
      reference:attestationTransfer.reference,
      created_at:attestationTransfer.completed_at,
      sender_iban:attestationTransfer.sender_account_display,
      beneficiary_name:attestationTransfer.beneficiary_name,
      iban:attestationTransfer.beneficiary_account_display,
      bank_name:attestationTransfer.beneficiary_bank_name||attestationTransfer.beneficiary_bank||'',
      beneficiary_country:attestationTransfer.beneficiary_country||'',
      condition_text:''
    };
    const internalPdfSource={
      name:attestationTransfer.sender_name,
      bank_country:attestationTransfer.sender_bank_country||'',
      iban:attestationTransfer.sender_account_display
    };
    const pdf=await generateExternalTransferPdf(internalPdfTransfer,internalPdfSource,pdfLang);

    res.setHeader(
      'Content-Type',
      'application/pdf'
    );

    res.setHeader(
      'Content-Disposition',
      'inline; filename="attestation-virement-interne-' +
      attestationTransfer.id +
      '.pdf"'
    );

    res.send(pdf);

  }catch(error){

    console.error(
      'Erreur génération PDF virement interne:',
      error
    );

    res.status(500).json({
      error:'INTERNAL_TRANSFER_PDF_FAILED'
    });

  }

});


app.post('/api/admin/internal-transfers/:id/validate',adminAuth,(req,res)=>{

  try{

    const id=Number(req.params.id);

    if(!Number.isInteger(id) || id<=0){
      return res.status(400).json({
        error:'INVALID_TRANSFER_ID'
      });
    }

    const result=db.transaction(()=>{

      const transfer=db.prepare(`
        SELECT *
        FROM internal_transfers
        WHERE id=?
      `).get(id);

      if(!transfer){
        throw new Error('INTERNAL_TRANSFER_NOT_FOUND');
      }

      if(transfer.status!=='pending'){
        throw new Error('INTERNAL_TRANSFER_NOT_PENDING');
      }

      const sender=db.prepare(`
        SELECT *
        FROM users
        WHERE id=?
      `).get(transfer.sender_user_id);

      const beneficiary=db.prepare(`
        SELECT *
        FROM users
        WHERE id=?
      `).get(transfer.beneficiary_user_id);

      if(!sender){
        throw new Error('SENDER_NOT_FOUND');
      }

      if(!beneficiary){
        throw new Error('BENEFICIARY_NOT_FOUND');
      }

      const amountCents=Number(transfer.amount_cents||0);

      if(!Number.isInteger(amountCents) || amountCents<=0){
        throw new Error('INVALID_TRANSFER_AMOUNT');
      }

      const senderBalance=Number(sender.balance_cents||0);

      if(senderBalance<amountCents){
        throw new Error('INSUFFICIENT_FUNDS');
      }

      const nowValue=new Date().toISOString();

      const newSenderBalance=
        senderBalance-amountCents;

      const beneficiaryBalance=
        Number(beneficiary.balance_cents||0);

      const newBeneficiaryBalance=
        beneficiaryBalance+amountCents;

      db.prepare(`
        UPDATE users
        SET balance_cents=?
        WHERE id=?
      `).run(
        newSenderBalance,
        sender.id
      );

      db.prepare(`
        UPDATE users
        SET balance_cents=?
        WHERE id=?
      `).run(
        newBeneficiaryBalance,
        beneficiary.id
      );

      db.prepare(`
        INSERT INTO transactions(
          user_id,
          kind,
          label,
          amount_cents,
          balance_after_cents,
          created_at
        )
        VALUES(?,?,?,?,?,?)
      `).run(
        sender.id,
        'debit',
        'Virement interne #'+transfer.reference,
        -amountCents,
        newSenderBalance,
        nowValue
      );

      db.prepare(`
        INSERT INTO transactions(
          user_id,
          kind,
          label,
          amount_cents,
          balance_after_cents,
          created_at
        )
        VALUES(?,?,?,?,?,?)
      `).run(
        beneficiary.id,
        'credit',
        'Virement interne #'+transfer.reference,
        amountCents,
        newBeneficiaryBalance,
        nowValue
      );

      const update=db.prepare(`
        UPDATE internal_transfers
        SET
          status='completed',
          validated_at=?,
          completed_at=?
        WHERE id=?
          AND status='pending'
      `).run(
        nowValue,
        nowValue,
        id
      );

      if(update.changes!==1){
        throw new Error('INTERNAL_TRANSFER_STATUS_UPDATE_FAILED');
      }

      return {
        transfer,
        sender,
        beneficiary,
        newSenderBalance,
        newBeneficiaryBalance,
        nowValue
      };

    })();

    const tracking=db.prepare("SELECT * FROM transfer_tracking WHERE transfer_type='internal' AND transfer_id=?").get(id);
    if(tracking && tracking.status!=='completed'){
      db.prepare('UPDATE transfer_tracking SET status=?,updated_at=? WHERE id=?').run('completed',now(),tracking.id);
    }

    const amountText=
      (Number(result.transfer.amount_cents||0)/100)
        .toLocaleString('fr-FR',{
          minimumFractionDigits:2,
          maximumFractionDigits:2
        });

    const message=
      'Votre virement interne de ' +
      amountText +
      ' USD a été validé et crédité sur votre compte. ' +
      'Référence : ' +
      result.transfer.reference +
      '. Les fonds sont maintenant disponibles.';

    const method=
      String(
        result.beneficiary.notification_method || 'email'
      ).toLowerCase();

    if(
      method==='sms' &&
      result.beneficiary.phone
    ){

      sendInfobipSms({
        to:result.beneficiary.phone,
        message
      }).catch(error=>{
        console.error(
          'Erreur SMS validation virement interne:',
          error
        );
      });

    }else if(
      result.beneficiary.email
    ){

      sendTransactionEmail({
        to:result.beneficiary.email,
        name:result.beneficiary.name,
        subject:
          'Virement interne validé — ' +
          result.transfer.reference,
        title:'Virement interne validé',
        message,
        amountCents:result.transfer.amount_cents,
        balanceCents:result.newBeneficiaryBalance,
        showBalance:true,
        language:
          result.beneficiary.notification_language || 'fr'
      }).catch(error=>{
        console.error(
          'Erreur email validation virement interne:',
          error
        );
      });

    }

    res.json({
      ok:true,
      id,
      reference:result.transfer.reference,
      status:'completed'
    });

  }catch(error){

    console.error(
      'Erreur validation virement interne:',
      error
    );

    const knownErrors=[
      'INTERNAL_TRANSFER_NOT_FOUND',
      'INTERNAL_TRANSFER_NOT_PENDING',
      'SENDER_NOT_FOUND',
      'BENEFICIARY_NOT_FOUND',
      'INVALID_TRANSFER_AMOUNT',
      'INSUFFICIENT_FUNDS',
      'INTERNAL_TRANSFER_STATUS_UPDATE_FAILED'
    ];

    const code=
      knownErrors.includes(error.message)
        ? error.message
        : 'INTERNAL_TRANSFER_VALIDATION_FAILED';

    const status=
      code==='INTERNAL_TRANSFER_NOT_FOUND'
        ? 404
        : code==='INTERNAL_TRANSFER_NOT_PENDING'
          ? 409
          : code==='INSUFFICIENT_FUNDS'
            ? 400
            : 500;

    res.status(status).json({
      error:code
    });

  }

});


app.post('/api/admin/setup',(req,res)=>{
  const count=db.prepare(
    'SELECT COUNT(*) AS total FROM admins'
  ).get();

  if(count.total>0){
    return res.status(403).json({
      error:'ADMIN_ALREADY_EXISTS'
    });
  }

  const name=String(req.body.name||'').trim();
  const email=String(req.body.email||'').trim().toLowerCase();
  const password=String(req.body.password||'');

  if(
    name.length<2 ||
    !email.includes('@') ||
    password.length<8
  ){
    return res.status(400).json({
      error:'INVALID_FIELDS'
    });
  }

  try{
    const result=db.prepare(`
      INSERT INTO admins
      (name,email,password_hash,active,created_at)
      VALUES(?,?,?,?,?)
    `).run(
      name,
      email,
      hash(password),
      1,
      now()
    );

    res.json({
      ok:true,
      id:result.lastInsertRowid,
      email
    });

  }catch(e){
    res.status(409).json({
      error:'EMAIL_EXISTS'
    });
  }
});

function adminAuth(req,res,next){
  if(!req.session.admin){
    return res.status(401).json({
      error:'ADMIN_REQUIRED'
    });
  }

  next();
}

app.post('/api/admin/login',(req,res)=>{
  const email=String(req.body.email||'').trim().toLowerCase();
  const password=String(req.body.password||'');

  const admin=db.prepare(`
    SELECT id,name,email,password_hash,active
    FROM admins
    WHERE email=?
  `).get(email);

  if(!admin || admin.password_hash!==hash(password)){
    return res.status(401).json({
      error:'INVALID_ADMIN_LOGIN'
    });
  }

  if(admin.active===0){
    return res.status(403).json({
      error:'ADMIN_DISABLED'
    });
  }

  regenerateSession(req, err => {
    if (err) {
      console.error('ADMIN_SESSION_REGENERATE_FAILED', err);
      return res.status(500).json({error:'SESSION_CREATE_FAILED'});
    }

    req.session.admin=true;
    req.session.adminId=admin.id;
    req.session.adminEmail=admin.email;

    req.session.save(saveError => {
      if (saveError) {
        console.error('ADMIN_SESSION_SAVE_FAILED', saveError);
        return res.status(500).json({error:'SESSION_SAVE_FAILED'});
      }

      res.json({
        ok:true,
        name:admin.name,
        email:admin.email
      });
    });
  });
});

app.post('/api/admin/logout',(req,res)=>{
  delete req.session.admin;
  delete req.session.adminId;
  delete req.session.adminEmail;
  req.session.save(err=>{
    if(err)return res.status(500).json({error:'LOGOUT_FAILED'});
    res.json({ok:true});
  });
});

app.get('/api/me',auth,(req,res)=>{

  const u = db.prepare(`
    SELECT
      id,
      name,
      first_name,
      last_name,
      email,
      balance_cents,
      created_at,
      account_currency,
      notification_language,
      bank_code,
      branch_code,
      rib_account_number,
      rib_key,
      iban,
      bic,
      bank_country
    FROM users
    WHERE id=?
  `).get(req.session.uid);

  if(!u){
    return res.status(404).json({
      error:'USER_NOT_FOUND'
    });
  }

  res.json({
    ...u,
    account_no:accountNumber(u.id),
    rib:{
      bank_code:u.bank_code,
      branch_code:u.branch_code,
      account_number:u.rib_account_number,
      rib_key:u.rib_key,
      full_rib:[
        u.bank_code || '',
        u.branch_code || '',
        u.rib_account_number || '',
        u.rib_key || ''
      ].join(''),
      iban:u.iban,
      bic:u.bic,
      bank_country:u.bank_country
    }
  });

});

app.get('/api/independent-transfer/recipient', auth, (req,res)=>{
  const reference=String(req.query.reference||'').trim().toUpperCase();

  if(!reference || reference.length>100)
    return res.status(400).json({error:'INVALID_REFERENCE'});

  try {
    const destination=db.prepare(`
      SELECT reference,holder,bank_name,country,currency,status,archived_at
      FROM independent_accounts
      WHERE UPPER(TRIM(reference))=? AND archived_at IS NULL
      LIMIT 1
    `).get(reference);

    if(!destination || destination.status!=='active')
      return res.status(404).json({error:'INDEPENDENT_ACCOUNT_NOT_FOUND'});

    const source=db.prepare(`
      SELECT account_currency,active
      FROM users WHERE id=?
    `).get(req.session.uid);

    if(!source || Number(source.active)!==1)
      return res.status(403).json({error:'SOURCE_ACCOUNT_INACTIVE'});

    const sourceCurrency=String(source.account_currency||'').trim().toUpperCase();
    const destinationCurrency=String(destination.currency||'').trim().toUpperCase();

    if(!/^[A-Z]{3}$/.test(sourceCurrency) ||
       !/^[A-Z]{3}$/.test(destinationCurrency))
      return res.status(409).json({error:'ACCOUNT_CURRENCY_MISSING'});

    if(sourceCurrency!==destinationCurrency)
      return res.status(409).json({error:'CURRENCY_MISMATCH'});

    res.json({
      ok:true,
      recipient:{
        reference:destination.reference,
        holder:destination.holder,
        bank_name:destination.bank_name,
        country:destination.country,
        currency:destinationCurrency
      }
    });
  } catch(error) {
    console.error('INDEPENDENT_TRANSFER_RECIPIENT_LOOKUP_FAILED',error);
    res.status(500).json({error:'RECIPIENT_LOOKUP_FAILED'});
  }
});

app.post('/api/independent-transfer', auth, (req,res)=>{
  const destinationReference=String(req.body.destination_reference||'')
    .trim().toUpperCase();
  const amountCents=independentMoneyToCents(req.body.amount);
  const reason=String(req.body.reason||'').trim().slice(0,500);

  if(!destinationReference || destinationReference.length>100 ||
     amountCents===null || amountCents<=0 || !reason)
    return res.status(400).json({error:'INVALID_TRANSFER_DATA'});

  try {
    const source=db.prepare(`
      SELECT id,name,email,phone,address,country,account_currency,
             balance_cents,active,notification_method,notification_language
      FROM users WHERE id=?
    `).get(req.session.uid);

    if(!source)
      return res.status(404).json({error:'SOURCE_ACCOUNT_NOT_FOUND'});
    if(Number(source.active)!==1)
      return res.status(409).json({error:'SOURCE_ACCOUNT_INACTIVE'});

    const destination=db.prepare(`
      SELECT id,reference,holder,holder_email,holder_phone,holder_address,
             country,bank_name,bank_address,currency,balance_cents,status,archived_at
      FROM independent_accounts
      WHERE UPPER(TRIM(reference))=? AND archived_at IS NULL
      LIMIT 1
    `).get(destinationReference);

    if(!destination)
      return res.status(404).json({error:'DESTINATION_ACCOUNT_NOT_FOUND'});
    if(destination.status!=='active')
      return res.status(409).json({error:'DESTINATION_ACCOUNT_INACTIVE'});

    const sourceCurrency=String(source.account_currency||'').trim().toUpperCase();
    const destinationCurrency=String(destination.currency||'').trim().toUpperCase();

    if(!/^[A-Z]{3}$/.test(sourceCurrency) ||
       !/^[A-Z]{3}$/.test(destinationCurrency))
      return res.status(409).json({error:'ACCOUNT_CURRENCY_MISSING'});
    if(sourceCurrency!==destinationCurrency)
      return res.status(409).json({error:'CURRENCY_MISMATCH'});
    if(Number(source.balance_cents)<amountCents)
      return res.status(409).json({error:'INSUFFICIENT_BALANCE'});

    const senderSnapshot={
      user_id:source.id,
      name:source.name,
      email:source.email,
      phone:source.phone||'',
      address:source.address||'',
      country:source.country||'',
      currency:sourceCurrency
    };

    const beneficiarySnapshot={
      account_id:destination.id,
      reference:destination.reference,
      holder:destination.holder,
      email:destination.holder_email||'',
      phone:destination.holder_phone||'',
      address:destination.holder_address||'',
      country:destination.country||'',
      bank_name:destination.bank_name||'',
      bank_address:destination.bank_address||'',
      currency:destinationCurrency
    };

    const timestamp=now();
    const reference='BID-INT-'+timestamp.slice(0,4)+'-'+
      crypto.randomBytes(5).toString('hex').toUpperCase();
    const method=['email','sms'].includes(source.notification_method)
      ? source.notification_method : 'email';
    const language=['fr','en','ar'].includes(
      String(source.notification_language||'').toLowerCase()
    ) ? String(source.notification_language).toLowerCase() : 'fr';
    const conditionText='Vérification et validation administrative du dossier avant toute exécution.';

    const create=db.transaction(()=>{
      const currentSource=db.prepare(`
        SELECT balance_cents,active,account_currency
        FROM users WHERE id=?
      `).get(req.session.uid);

      const currentDestination=db.prepare(`
        SELECT status,currency,archived_at
        FROM independent_accounts WHERE id=?
      `).get(destination.id);

      if(!currentSource || Number(currentSource.active)!==1)
        throw new Error('SOURCE_ACCOUNT_INACTIVE');
      if(!currentDestination || currentDestination.status!=='active' ||
         currentDestination.archived_at)
        throw new Error('DESTINATION_ACCOUNT_INACTIVE');
      if(String(currentSource.account_currency||'').toUpperCase()!==sourceCurrency ||
         String(currentDestination.currency||'').toUpperCase()!==destinationCurrency)
        throw new Error('CURRENCY_CHANGED');
      if(Number(currentSource.balance_cents)<amountCents)
        throw new Error('INSUFFICIENT_BALANCE');

      const result=db.prepare(`
        INSERT INTO independent_internal_transfers(
          reference,source_user_id,destination_independent_account_id,
          sender_snapshot_json,beneficiary_snapshot_json,amount_cents,currency,
          reason,condition_text,notification_method,notification_language,
          status,created_at,updated_at,created_by
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,'preparation',?,?,?)
      `).run(
        reference,source.id,destination.id,
        JSON.stringify(senderSnapshot),JSON.stringify(beneficiarySnapshot),
        amountCents,sourceCurrency,reason,conditionText,method,language,
        timestamp,timestamp,req.session.uid
      );

      db.prepare(`
        INSERT INTO independent_internal_transfer_history(
          transfer_id,old_status,new_status,note,changed_by,created_at
        ) VALUES(?,'','preparation','Dossier créé par le client',?,?)
      `).run(Number(result.lastInsertRowid),req.session.uid,timestamp);

      return Number(result.lastInsertRowid);
    });

    const id=create.immediate();
    res.status(201).json({
      ok:true,id,reference,status:'preparation',
      message:'Dossier enregistré pour validation administrative.'
    });
  } catch(error) {
    const known=[
      'SOURCE_ACCOUNT_INACTIVE','DESTINATION_ACCOUNT_INACTIVE',
      'CURRENCY_CHANGED','INSUFFICIENT_BALANCE'
    ];
    if(known.includes(error.message))
      return res.status(409).json({error:error.message});

    console.error('INDEPENDENT_TRANSFER_CREATE_FAILED',error);
    res.status(500).json({error:'TRANSFER_CREATE_FAILED'});
  }
});

app.get('/api/me/photo',auth,(req,res)=>{
  const user=db.prepare(
    'SELECT photo_data FROM users WHERE id=?'
  ).get(req.session.uid);

  if(!user){
    return res.status(404).json({error:'USER_NOT_FOUND'});
  }

  res.json({photo_data:user.photo_data || null});
});
app.get('/api/admin/me',adminAuth,(req,res)=>{
  res.json({
    ok:true,
    email:req.session.adminEmail
  });
});

app.get('/api/admin/users',adminAuth,(req,res)=>{

  const users = db.prepare(`
    SELECT
      id,
      name,
      email,
      balance_cents,
      created_at,
      active,
      bank_country,
      account_currency,
      phone,
      address,
      country,
      notification_method,
      notification_language,
      iban,
      bic,
      bank_code,
      branch_code,
      rib_account_number,
      rib_key
    FROM users
    ORDER BY id DESC
  `).all();

  res.json(users.map(u=>({
    ...u,
    account_no: u.iban || '—',
    iban: u.iban || '—',
    bic: u.bic || '—'
  })));

});
app.post('/api/admin/users',adminAuth,async (req,res)=>{

  const firstName =
    String(req.body.firstName || '').trim();

  const lastName =
    String(req.body.lastName || '').trim();

  const name =
    `${firstName} ${lastName}`.trim();

  const email =
    String(req.body.email || '')
      .trim()
      .toLowerCase();

  const password =
    String(req.body.password || '');
 const bankCountry =
  String(req.body.bankCountry || 'MA')
    .toUpperCase();

if(!['MA','AE'].includes(bankCountry)){
  return res.status(400).json({
    error:'INVALID_BANK_COUNTRY'
  });
}

  const balance =
    Math.round(
      Number(req.body.balance || 0) * 100
    );

  const monthlyIncome =
    Math.round(
      Number(req.body.monthlyIncome || 0) * 100
    );


  if(
    !firstName ||
    !lastName ||
    name.length < 2 ||
    !email.includes('@') ||
    password.length < 8 ||
    !req.body.notificationMethod ||
    !Number.isFinite(balance) ||
    balance < 0 ||
    !Number.isFinite(monthlyIncome) ||
    monthlyIncome < 0
  ){

    return res.status(400).json({
      error:'INVALID_FIELDS'
    });

  }


  const photoData = req.body.photoData || null;
  if (photoData !== null && (
    typeof photoData !== 'string' ||
    photoData.length > 7100000 ||
    !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(photoData)
  )) {
    return res.status(400).json({ error: 'INVALID_PHOTO' });
  }

  try{

    const r =
      db.prepare(`
  INSERT INTO users
  (
    name,
    email,
    password_hash,
    balance_cents,
    created_at,
    active,
    bank_country,

    first_name,
    last_name,
    birth_date,
    birth_place,
    nationality,
    gender,
    marital_status,

    phone,
    address,
    city,
    country,

    id_type,
    id_number,
    id_issue_date,
    id_expiry_date,
    id_country,

    profession,
    employer,
    business_sector,
    monthly_income_cents,
    income_source,

    account_type,
    account_currency,
    notification_method
  )
  VALUES
  (
    ?,
    ?,
    ?,
    ?,
    ?,
    1,
    ?,

    ?,
    ?,
    ?,
    ?,
    ?,
    ?,
    ?,

    ?,
    ?,
    ?,
    ?,

    ?,
    ?,
    ?,
    ?,
    ?,

    ?,
    ?,
    ?,
    ?,
    ?,

    ?,
    ?,
    ?
  )
`)
.run(

          name,
  email,
  hash(password),
  balance,
  now(),
  bankCountry,

  firstName,
        lastName,
        String(req.body.birthDate || ''),
        String(req.body.birthPlace || '').trim(),
        String(req.body.nationality || '').trim(),
        String(req.body.gender || ''),
        String(req.body.maritalStatus || ''),

        String(req.body.phone || '').trim(),
        String(req.body.address || '').trim(),
        String(req.body.city || '').trim(),
        String(req.body.country || '').trim(),

        String(req.body.idType || ''),
        String(req.body.idNumber || '').trim(),
        String(req.body.idIssueDate || ''),
        String(req.body.idExpiryDate || ''),
        String(req.body.idCountry || '').trim(),

        String(req.body.profession || '').trim(),
        String(req.body.employer || '').trim(),
        String(req.body.businessSector || '').trim(),
        monthlyIncome,
        String(req.body.incomeSource || '').trim(),

  String(req.body.accountType || ''),
String(req.body.accountCurrency || 'USD'),
String(req.body.notificationMethod || '')

);      

    
const userId = Number(r.lastInsertRowid);

if (photoData) {
  db.prepare("UPDATE users SET photo_data=? WHERE id=?")
    .run(photoData, userId);
}

const interfaceLanguage =
  ['fr', 'en', 'ar'].includes(
    String(
      req.body.interfaceLanguage ||
      req.body.notificationLanguage ||
      'fr'
    )
  )
    ? String(
        req.body.interfaceLanguage ||
        req.body.notificationLanguage ||
        'fr'
      )
    : 'fr';

db.prepare(`
  UPDATE users
  SET notification_language=?
  WHERE id=?
`).run(
  interfaceLanguage,
  userId
);

const rib = saveRibData(
  userId,
  bankCountry
);
if(email){

  try{

    await sendAccountCreationEmail({
      to:email,
      firstName:firstName,
      lastName:lastName,
      email:email,
      iban:rib.iban,
      bic:rib.bic,
      language:String(req.body.notificationLanguage || 'fr')
    });

  }catch(emailError){

    console.error(
      'Erreur lors de l’envoi de l’e-mail :',
      emailError
    );

  }

}

if(String(req.body.notificationMethod || '') === 'sms'){

  try{

    let smsText='';

    if(interfaceLanguage === 'en'){

      smsText =
        `Banque Islamique de Développement: ` +
        `Your account has been created successfully. ` +
        `Email: ${email}. ` +
        `Temporary password: ${password}. ` +
        `IBAN: ${rib.iban}. ` +
        `BIC: ${rib.bic}.`;

    }else if(interfaceLanguage === 'ar'){

      smsText =
        `بنك التنمية الإسلامي: ` +
        `تم إنشاء حسابك بنجاح. ` +
        `البريد الإلكتروني: ${email}. ` +
        `كلمة المرور المؤقتة: ${password}. ` +
        `IBAN: ${rib.iban}. ` +
        `BIC: ${rib.bic}.`;

    }else{

      smsText =
        `Banque Islamique de Développement : ` +
        `Votre compte a été créé avec succès. ` +
        `E-mail : ${email}. ` +
        `Mot de passe temporaire : ${password}. ` +
        `IBAN : ${rib.iban}. ` +
        `BIC : ${rib.bic}.`;

    }

    await sendInfobipSms({
      to:phone,
      text:smsText
    });

    console.log(
      'SMS Infobip envoyé avec succès à',
      phone
    );

  }catch(smsError){

    console.error(
      'Erreur lors de l’envoi du SMS Infobip :',
      smsError
    );

  }

}
res.json({
  ok:true,
  id:userId,
  account_no:accountNumber(userId),
  rib:{
    bank_code:rib.bank_code,
    branch_code:rib.branch_code,
    account_number:rib.rib_account_number,
    rib_key:rib.rib_key,
    iban:rib.iban,
    bic:rib.bic
  }
});

  }catch(e){

    console.error(e);

    if(
      String(e.message || '')
        .includes('UNIQUE constraint failed: users.email')
    ){

      return res.status(409).json({
        error:'EMAIL_EXISTS'
      });

    }

    res.status(500).json({
      error:'CREATE_USER_FAILED'
    });

  }

});
app.delete('/api/admin/users/:id',adminAuth,(req,res)=>{
  const id=Number(req.params.id);

  if(!Number.isInteger(id)||id<1){
    return res.status(400).json({
      error:'INVALID_ID'
    });
  }

  try{
    const deleteUser=db.transaction(()=>{
      const user=db.prepare(
        'SELECT id FROM users WHERE id=?'
      ).get(id);

      if(!user){
        throw new Error('USER_NOT_FOUND');
      }

      db.prepare(
        'DELETE FROM transactions WHERE user_id=?'
      ).run(id);

      db.prepare(
        'DELETE FROM beneficiaries WHERE user_id=?'
      ).run(id);

      db.prepare(
        'DELETE FROM incoming_transfers WHERE user_id=?'
      ).run(id);

      db.prepare(
        'DELETE FROM external_transfers WHERE source_user_id=?'
      ).run(id);

      db.prepare(
        'DELETE FROM users WHERE id=?'
      ).run(id);
    });

    deleteUser();

    res.json({
      ok:true
    });

  }catch(e){

    if(e.message==='USER_NOT_FOUND'){
      return res.status(404).json({
        error:'USER_NOT_FOUND'
      });
    }

    console.error(
      'ADMIN_USER_DELETE_FAILED:',
      e
    );

    res.status(500).json({
      error:'USER_DELETE_FAILED'
    });
  }
});

app.get('/api/admin/users/:id/photo',adminAuth,(req,res)=>{
  const id = Number(req.params.id);
  const user = db.prepare(
    'SELECT photo_data FROM users WHERE id=?'
  ).get(id);
  if (!user) {
    return res.status(404).json({ error: 'USER_NOT_FOUND' });
  }
  res.json({ photo_data: user.photo_data || null });
});

app.patch('/api/admin/users/:id',adminAuth,(req,res)=>{

  const id=Number(req.params.id);

  const user=db.prepare(
    'SELECT * FROM users WHERE id=?'
  ).get(id);

  if(!user){
    return res.status(404).json({
      error:'USER_NOT_FOUND'
    });
  }

  const body=req.body;

  if (typeof body.photoData === 'string' && body.photoData !== '' && (
    body.photoData.length > 7100000 ||
    !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(body.photoData)
  )) {
    return res.status(400).json({ error: 'INVALID_PHOTO' });
  }

  const firstName = String(
    body.first_name !== undefined
      ? body.first_name
      : user.first_name || ''
  ).trim();

  const lastName = String(
    body.last_name !== undefined
      ? body.last_name
      : user.last_name || ''
  ).trim();

  const nameFieldsProvided =
    body.first_name !== undefined ||
    body.last_name !== undefined;

  if (nameFieldsProvided && (!firstName || !lastName)) {
    return res.status(400).json({
      error: 'INVALID_NAME_FIELDS'
    });
  }

  const name = nameFieldsProvided
    ? `${firstName} ${lastName}`.trim()
    : String(user.name || '').trim();

  const email=String(
    body.email!==undefined ? body.email : user.email
  ).trim().toLowerCase();

  const active=
    body.active===undefined
      ? user.active
      : Number(body.active);

  try{

    db.prepare(`
      UPDATE users SET

        name=?,
        email=?,
        active=?,

        first_name=?,
        last_name=?,
        birth_date=?,
        birth_place=?,
        nationality=?,
        gender=?,
        marital_status=?,

        phone=?,
        address=?,
        city=?,
        country=?,

        id_type=?,
        id_number=?,
        id_issue_date=?,
        id_expiry_date=?,
        id_country=?,

        profession=?,
        employer=?,
        business_sector=?,
        monthly_income=?,
        income_source=?,

        account_type=?,
        account_currency=?

      WHERE id=?

    `).run(

      name,
      email,
      active,

      firstName,
      lastName,
      body.birth_date ?? user.birth_date ?? '',
      body.birth_place ?? user.birth_place ?? '',
      body.nationality ?? user.nationality ?? '',
      body.gender ?? user.gender ?? '',
      body.marital_status ?? user.marital_status ?? '',

      body.phone ?? user.phone ?? '',
      body.address ?? user.address ?? '',
      body.city ?? user.city ?? '',
      body.country ?? user.country ?? '',

      body.id_type ?? user.id_type ?? '',
      body.id_number ?? user.id_number ?? '',
      body.id_issue_date ?? user.id_issue_date ?? '',
      body.id_expiry_date ?? user.id_expiry_date ?? '',
      body.id_country ?? user.id_country ?? '',

      body.profession ?? user.profession ?? '',
      body.employer ?? user.employer ?? '',
      body.business_sector ?? user.business_sector ?? '',
      body.monthly_income ?? user.monthly_income ?? '',
      body.income_source ?? user.income_source ?? '',

      body.account_type ?? user.account_type ?? '',
      body.account_currency ?? user.account_currency ?? '',

      id
    );

    if (typeof body.photoData === 'string') {
      db.prepare("UPDATE users SET photo_data=? WHERE id=?")
        .run(body.photoData || null, id);
    }

    if(body.password){

      db.prepare(`
        UPDATE users
        SET password_hash=?
        WHERE id=?
      `).run(
        hash(String(body.password)),
        id
      );

    }

    res.json({
      ok:true
    });

  }catch(e){

    console.error(
      'Erreur modification utilisateur:',
      e
    );

    if(
      String(e.message||'')
        .toLowerCase()
        .includes('unique')
    ){
      return res.status(409).json({
        error:'EMAIL_EXISTS'
      });
    }

    res.status(500).json({
      error:'UPDATE_FAILED'
    });

  }

});

app.delete('/api/admin/incoming-transfers/:id',adminAuth,(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:'INVALID_TRANSFER_ID'});
  try{
    const remove=db.transaction(()=>{
      const row=db.prepare('SELECT * FROM incoming_transfers WHERE id=?').get(id);
      if(!row) throw new Error('INCOMING_TRANSFER_NOT_FOUND');
      db.prepare('INSERT INTO admin_deleted_records(record_type,record_id,record_json,deleted_by,deleted_at) VALUES(?,?,?,?,?)')
        .run('incoming_transfer',id,JSON.stringify(row),'admin',now());
      db.prepare('DELETE FROM incoming_transfers WHERE id=?').run(id);
    });
    remove();
    return res.json({ok:true});
  }catch(e){
    if(e.message==='INCOMING_TRANSFER_NOT_FOUND') return res.status(404).json({error:e.message});
    console.error('ADMIN_INCOMING_TRANSFER_DELETE_FAILED',e);
    return res.status(500).json({error:'ADMIN_INCOMING_TRANSFER_DELETE_FAILED'});
  }
});

app.delete('/api/admin/users/:userId/transactions/:transactionId',adminAuth,(req,res)=>{
  const userId=Number(req.params.userId), transactionId=Number(req.params.transactionId);
  if(!Number.isInteger(userId)||userId<1||!Number.isInteger(transactionId)||transactionId<1)
    return res.status(400).json({error:'INVALID_TRANSACTION_ID'});
  try{
    const remove=db.transaction(()=>{
      const row=db.prepare('SELECT * FROM transactions WHERE id=? AND user_id=?').get(transactionId,userId);
      if(!row) throw new Error('TRANSACTION_NOT_FOUND');
      db.prepare('INSERT INTO admin_deleted_records(record_type,record_id,record_json,deleted_by,deleted_at) VALUES(?,?,?,?,?)')
        .run('internal_transaction',transactionId,JSON.stringify(row),'admin',now());
      db.prepare('DELETE FROM transactions WHERE id=? AND user_id=?').run(transactionId,userId);
    });
    remove();
    return res.json({ok:true});
  }catch(e){
    if(e.message==='TRANSACTION_NOT_FOUND') return res.status(404).json({error:e.message});
    console.error('ADMIN_INTERNAL_TRANSACTION_DELETE_FAILED',e);
    return res.status(500).json({error:'ADMIN_INTERNAL_TRANSACTION_DELETE_FAILED'});
  }
});

app.get('/api/admin/users/:id/transactions',adminAuth,(req,res)=>{
  const id=Number(req.params.id);

  const tx=db.prepare(`
    SELECT *
    FROM transactions
    WHERE user_id=?
    ORDER BY id DESC
  `).all(id);

  res.json(tx);
});


// ===============================
// ADMIN — VIREMENTS ENTRANTS 
// ===============================


app.post('/api/external-transfers',auth,(req,res)=>{
  try{

    const userId=req.session.uid;
    const sourceUser=db.prepare(`
  SELECT account_currency
  FROM users
  WHERE id=?
`).get(userId);

if(!sourceUser){
  return res.status(404).json({
    error:'SOURCE_ACCOUNT_NOT_FOUND'
  });
}

const currency=
  String(sourceUser.account_currency||'USD')
    .trim()
    .toUpperCase();

    const beneficiaryName=String(req.body.beneficiaryName||'').trim();
    const beneficiaryCountry=String(req.body.beneficiaryCountry||'').trim();
    const bankName=String(req.body.bankName||'').trim();
    const accountNo=String(req.body.accountNo||'').trim();
    const iban=String(req.body.iban||'').trim();
    const bic=String(req.body.bic||'').trim();
    const reason=String(req.body.reason||'').trim();
    const conditionText=String(req.body.conditionText||'').trim();
    const beneficiaryPhone=String(req.body.beneficiaryPhone||'').trim();
    const bankOriginCountry=String(req.body.bankOriginCountry||'').trim().toUpperCase();

    const bankOrigins={
      MA:{
        country:'Maroc',
        address:'10, Avenue du Développement, Casablanca, Maroc'
      },
      AE:{
        country:'Émirats arabes unis (Dubaï)',
        address:'Head Office Building 2, Al Maktoum Road, Opposite DNATA, Deira, P.O. Box 1080, Dubai, United Arab Emirates'
      }
    };

    const bankOrigin=bankOrigins[bankOriginCountry];

    if(!bankOrigin){
      return res.status(400).json({error:'INVALID_BANK_ORIGIN'});
    }

    const amountCents=parseCents(req.body.amount);

    const balanceUser=db.prepare(`
      SELECT balance_cents
      FROM users
      WHERE id=?
    `).get(userId);

    if(!balanceUser){
      return res.status(404).json({
        error:'SOURCE_ACCOUNT_NOT_FOUND'
      });
    }

    if(balanceUser.balance_cents < amountCents){
      return res.status(400).json({
        error:'INSUFFICIENT_BALANCE'
      });
    }

    if(!beneficiaryName){
      return res.status(400).json({error:'BENEFICIARY_NAME_REQUIRED'});
    }

    if(!beneficiaryCountry){
      return res.status(400).json({error:'BENEFICIARY_COUNTRY_REQUIRED'});
    }

    if(!bankName){
      return res.status(400).json({error:'BANK_NAME_REQUIRED'});
    }

    if(!accountNo && !iban){
      return res.status(400).json({error:'ACCOUNT_OR_IBAN_REQUIRED'});
    }

    if(!bic){
      return res.status(400).json({error:'BIC_REQUIRED'});
    }

    const bankDetailsCheck=validateExternalBankDetails({accountNo,iban,bic});
    if(!bankDetailsCheck.ok){
      return res.status(400).json({
        error:bankDetailsCheck.error,
        message:'Coordonnées bancaires invalides : vérifiez le format, l’IBAN et sa clé de contrôle. Cela ne confirme pas à lui seul que le compte existe.'
      });
    }

    if(!Number.isFinite(amountCents) || amountCents<=0){
      return res.status(400).json({error:'INVALID_AMOUNT'});
    }

    if(!conditionText){
      return res.status(400).json({error:'CONDITION_REQUIRED'});
    }

    const now=new Date().toISOString();

    const result=db.prepare(`
      INSERT INTO external_transfers(
        source_type,
        source_user_id,
        beneficiary_name,
        beneficiary_country,
        bank_name,
        account_no,
        iban,
        bic,
        amount_cents,
        currency,
               reason,
        beneficiary_email,
        beneficiary_phone,
        notification_method,
        notification_language,
        status,
        condition_text,
        condition_completed,
        provider,
        provider_transfer_id,
        provider_status,
        created_at,
        updated_at
      )
      VALUES(
        'client',
        ?,?,?,?,?,?,?,?,?,?,?,?,?,?,
        'pending_verification',
        ?,
        0,
        '',
        '',
        '',
        ?,
        ?
      )
    `).run(
      userId,
      beneficiaryName,
      beneficiaryCountry,
      bankName,
      accountNo,
      iban,
      bic,
      amountCents,
      currency,
            reason,
      '',
      beneficiaryPhone,
      '',
      '',
      conditionText,
      now,
      now
    );

    const trackingUser=db.prepare('SELECT name,email,notification_language FROM users WHERE id=?').get(userId);
    createTransferTracking({type:'external',transferId:Number(result.lastInsertRowid),userId,email:trackingUser?.email,name:trackingUser?.name,language:trackingUser?.notification_language,reference:'EXT-'+String(result.lastInsertRowid).padStart(8,'0'),status:'En cours de traitement'});
    res.json({
      ok:true,
      transferId:result.lastInsertRowid,
      status:'pending_verification'
    });

  }catch(error){

    console.error('Erreur création virement externe client:',error);

    res.status(500).json({
      error:'EXTERNAL_TRANSFER_CREATE_FAILED'
    });

  }
});

app.get('/api/admin/external-transfers',adminAuth,(req,res)=>{
  try{

    console.log('[DIAGNOSTIC BASE BANCAIRE]', {
      dbPath,
      workingDirectory: process.cwd(),
      externalTransfers: db.prepare('SELECT COUNT(*) AS total FROM external_transfers').get().total,
      users: db.prepare('SELECT COUNT(*) AS total FROM users').get().total
    });

    const rows=db.prepare(`
      SELECT
        et.*,
        u.name AS source_user_name,
        u.email AS source_user_email
      FROM external_transfers et
      LEFT JOIN users u
        ON u.id=et.source_user_id
      ORDER BY et.id DESC
    `).all();

    res.json(rows);

  }catch(error){

    console.error(
      'Erreur chargement virements externes admin:',
      error
    );

    res.status(500).json({
      error:'ADMIN_EXTERNAL_TRANSFERS_LOAD_FAILED'
    });

  }
});



app.get('/api/admin/external-transfers/:id/pdf',adminAuth,async (req,res)=>{
  try{

    const transferId=Number(req.params.id);

    if(!Number.isInteger(transferId) || transferId<=0){
      return res.status(400).json({
        error:'INVALID_TRANSFER_ID'
      });
    }

    const transfer=db.prepare(`
      SELECT *
      FROM external_transfers
      WHERE id=?
    `).get(transferId);

    if(!transfer){
      return res.status(404).json({
        error:'TRANSFER_NOT_FOUND'
      });
    }

    let sourceUser=null;

    if(transfer.source_user_id){
      sourceUser=db.prepare(`
        SELECT *
        FROM users
        WHERE id=?
      `).get(transfer.source_user_id);
    }

    const pdfBuffer=
      await generateExternalTransferPdf(
        transfer,
        sourceUser,
        ['fr','en','ar'].includes(req.query.lang)
          ? req.query.lang
          : (['fr','en','ar'].includes(transfer.notification_language) ? transfer.notification_language : 'fr'),
        {externalTracking:true}
      );

    const orderNumber=
      'OV-'+String(transfer.id).padStart(8,'0');

    res.setHeader('Cache-Control','no-store, no-cache, must-revalidate, private, max-age=0');
    res.setHeader('Pragma','no-cache');
    res.setHeader('Expires','0');

    res.setHeader(
      'Content-Type',
      'application/pdf'
    );

    res.setHeader(
      'Content-Disposition',
      'inline; filename="attestation-virement-'+
      orderNumber+
      '.pdf"'
    );

    res.send(pdfBuffer);

  }catch(error){

    console.error(
      'Erreur génération PDF ordre de virement:',
      error
    );

    res.status(500).json({
      error:'PDF_GENERATION_FAILED'
    });

  }
});


app.get('/api/admin/external-transfer-profiles',adminAuth,(req,res)=>{
  try{
    const profiles=db.prepare(`
      SELECT id,profile_name,country,bank_name,bank_address,bank_bic,
             sender_display_name
      FROM admin_transfer_profiles
      ORDER BY profile_name COLLATE NOCASE
    `).all();
    res.json(profiles);
  }catch(error){
    console.error('EXTERNAL_TRANSFER_PROFILES_GET_FAILED',error);
    res.status(500).json({error:'PROFILES_LOAD_FAILED'});
  }
});

app.post('/api/admin/external-transfer-profiles',adminAuth,(req,res)=>{
  try{
    const profileName=String(req.body.profileName||'').trim();
    const country=String(req.body.country||'').trim();
    const bankName=String(req.body.bankName||'').trim();
    const bankAddress=String(req.body.bankAddress||'').trim();
    const bankBic=String(req.body.bankBic||'').trim();
    const senderDisplayName=String(req.body.senderDisplayName||'').trim();

    if(!profileName||!country||!bankName||!bankAddress){
      return res.status(400).json({error:'PROFILE_FIELDS_REQUIRED'});
    }

    const now=new Date().toISOString();
    const result=db.prepare(`
      INSERT INTO admin_transfer_profiles(
        profile_name,country,bank_name,bank_address,bank_bic,
        sender_display_name,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?)
    `).run(
      profileName,country,bankName,bankAddress,bankBic,
      senderDisplayName,now,now
    );

    res.json({ok:true,profileId:Number(result.lastInsertRowid)});
  }catch(error){
    console.error('EXTERNAL_TRANSFER_PROFILE_SAVE_FAILED',error);
    res.status(500).json({error:'PROFILE_SAVE_FAILED'});
  }
});

app.post('/api/admin/external-transfers',adminAuth,(req,res)=>{
  try{

    const adminId=req.session.adminId||null;
    const sourceType=String(req.body.sourceType||'client').trim();
    const sourceUserId=sourceType==='client'?Number(req.body.sourceUserId):null;
    const sourceIndependentAccountId=sourceType==='independent'?Number(req.body.sourceIndependentAccountId):null;

    const beneficiaryName=String(req.body.beneficiaryName||'').trim();
    const beneficiaryCountry=String(req.body.beneficiaryCountry||'').trim();
    const bankName=String(req.body.bankName||'').trim();
    const accountNo=String(req.body.accountNo||'').trim();
    const iban=String(req.body.iban||'').trim();
    const bic=String(req.body.bic||'').trim();
    const currency=String(req.body.currency||'USD').trim().toUpperCase();
    const reason=String(req.body.reason||'').trim();
    const conditionText=String(req.body.conditionText||'').trim();
    const beneficiaryPhone=String(req.body.beneficiaryPhone||'').trim();
    const beneficiaryEmail=String(req.body.beneficiaryEmail||'').trim();
    const notificationMethod=String(req.body.notificationMethod||'email').trim().toLowerCase();
    const notificationLanguage=String(req.body.notificationLanguage||'fr').trim().toLowerCase();

    const bankAddress=String(req.body.bankAddress||'').trim();
    const beneficiaryBankDetails = req.body.beneficiaryBankDetails &&
      typeof req.body.beneficiaryBankDetails === 'object' &&
      !Array.isArray(req.body.beneficiaryBankDetails)
        ? req.body.beneficiaryBankDetails : {};
    const beneficiaryBankDetailsJson = JSON.stringify(beneficiaryBankDetails);
    const amountCents=parseCents(req.body.amount);

    if(!['client','independent'].includes(sourceType)){
      return res.status(400).json({error:'INVALID_SOURCE_TYPE'});
    }

    let sourceUser=null;
    let independentSource=null;
    if(sourceType==='client'){
      if(!Number.isInteger(sourceUserId) || sourceUserId<=0){
        return res.status(400).json({error:'SOURCE_ACCOUNT_REQUIRED'});
      }
      sourceUser=db.prepare(`
        SELECT *
        FROM users
        WHERE id=?
      `).get(sourceUserId);

      if(!sourceUser){
        return res.status(404).json({error:'SOURCE_ACCOUNT_NOT_FOUND'});
      }
    }else{
      if(!Number.isInteger(sourceIndependentAccountId)||sourceIndependentAccountId<=0){
        return res.status(400).json({error:'SOURCE_ACCOUNT_REQUIRED'});
      }
      independentSource=db.prepare(`
        SELECT *
        FROM independent_accounts
        WHERE id=? AND archived_at IS NULL
      `).get(sourceIndependentAccountId);
      if(!independentSource){
        return res.status(404).json({error:'SOURCE_ACCOUNT_NOT_FOUND'});
      }
      if(independentSource.status!=='active'){
        return res.status(409).json({error:'SOURCE_ACCOUNT_BLOCKED'});
      }
      if(String(independentSource.currency).toUpperCase()!==currency){
        return res.status(400).json({error:'SOURCE_CURRENCY_MISMATCH'});
      }
      // Les coordonnées émettrices sont saisies manuellement dans le compte interne.
      // Aucune référence bancaire n'est générée automatiquement.
    }

    if(!beneficiaryName){
      return res.status(400).json({error:'BENEFICIARY_NAME_REQUIRED'});
    }

    if(!beneficiaryCountry){
      return res.status(400).json({error:'BENEFICIARY_COUNTRY_REQUIRED'});
    }

    if(!bankName){
      return res.status(400).json({error:'BANK_NAME_REQUIRED'});
    }
    if(!bankAddress){
      return res.status(400).json({error:'BANK_ADDRESS_REQUIRED'});
    }

    if(!accountNo && !iban){
      return res.status(400).json({error:'ACCOUNT_OR_IBAN_REQUIRED'});
    }

    if(!bic){
      return res.status(400).json({error:'BIC_REQUIRED'});
    }

    const beneficiaryRules = {
      'Maroc': {bic:'MA', required:['bic','rib'], patterns:{rib:/^\d{24}$/}},
      'Cameroun': {bic:'CM', required:['bic','rib'], patterns:{rib:/^\d{23}$/}},
      'France': {bic:'FR', required:['bic','iban'], patterns:{iban:/^FR\d{2}\d{10}[A-Z0-9]{11}\d{2}$/}},
      'Émirats arabes unis': {bic:'AE', required:['bic','iban'], patterns:{iban:/^AE\d{21}$/}},
      'Canada': {bic:'CA', required:['bic','transit_number','institution_number','account_number'], patterns:{transit_number:/^\d{5}$/,institution_number:/^\d{3}$/}},
      'États-Unis': {bic:'US', required:['bic','transit_number','account_number'], patterns:{transit_number:/^\d{9}$/}},
      'Israël': {bic:'IL', required:['bic','iban'], patterns:{iban:/^IL\d{21}$/}},
      'Royaume-Uni': {bic:'GB', required:['bic','iban','transit_number','account_number'], patterns:{iban:/^GB\d{2}[A-Z]{4}\d{14}$/,transit_number:/^\d{6}$/,account_number:/^\d{8}$/}},
      'Îles Caïmans': {bic:'KY', required:['bic','account_number'], patterns:{account_number:/^\d{1,13}$/}},
      'Arabie saoudite': {bic:'SA', required:['bic','iban'], patterns:{iban:/^SA\d{22}$/}},
      'Suisse': {bic:'CH', required:['bic','iban'], patterns:{iban:/^CH\d{19}$/}},
      'Qatar': {bic:'QA', required:['bic','iban'], patterns:{iban:/^QA\d{2}[A-Z]{4}[A-Z0-9]{21}$/}}
    };

    const countryRule = beneficiaryRules[beneficiaryCountry];
    if (!countryRule) {
      return res.status(400).json({error:'UNSUPPORTED_BENEFICIARY_COUNTRY'});
    }

    for (const key of countryRule.required) {
      if (!String(beneficiaryBankDetails[key] || '').trim()) {
        return res.status(400).json({error:'BENEFICIARY_FIELD_REQUIRED',field:key});
      }
    }

    for (const [key,pattern] of Object.entries(countryRule.patterns)) {
      const value = String(beneficiaryBankDetails[key] || '').trim().toUpperCase();
      if (value && !pattern.test(value)) {
        return res.status(400).json({error:'INVALID_BENEFICIARY_FIELD',field:key});
      }
    }

    const bicValue = String(beneficiaryBankDetails.bic || '').trim().toUpperCase();
    if (!new RegExp('^[A-Z]{4}' + countryRule.bic + '[A-Z0-9]{2}(?:[A-Z0-9]{3})?$').test(bicValue)) {
      return res.status(400).json({error:'INVALID_BENEFICIARY_BIC'});
    }

    const beneficiaryBankCheck=validateExternalBankDetails({accountNo,iban,bic});
    if(!beneficiaryBankCheck.ok){
      return res.status(400).json({error:beneficiaryBankCheck.error});
    }

    if(!Number.isFinite(amountCents) || amountCents<=0){
      return res.status(400).json({error:'INVALID_AMOUNT'});
    }

    let issuerCountry;
    let senderBankName;
    let senderBankAddress;
    let senderBankBic='';
    let senderDisplayName='';
    let senderBankRib='';
    let senderRib='';
    let senderIban='';
    let senderBankTransitNumber='';
    let senderBankInstitutionNumber='';
    let senderBankAccountNumber='';
    if(independentSource){
      issuerCountry=String(independentSource.country||'').trim();
      senderBankName=String(independentSource.bank_name||'').trim();
      senderBankAddress=String(independentSource.bank_address||'').trim();
      senderDisplayName=String(independentSource.holder||'').trim().slice(0,160);
      senderBankBic=String(independentSource.bank_account_bic||'').trim();
      senderBankRib=String(independentSource.bank_account_rib||'').trim();
      senderIban=String(independentSource.bank_account_iban||'').trim();
      senderBankTransitNumber=String(independentSource.bank_transit_number||'').trim();
      senderBankInstitutionNumber=String(independentSource.bank_institution_number||'').trim();
      senderBankAccountNumber=String(independentSource.bank_account_number||'').trim();
      if(!issuerCountry||!senderBankName||!senderBankAddress){
        return res.status(400).json({error:'ISSUER_BANK_FIELDS_REQUIRED'});
      }
    }else{
      const sourceCountry=String(sourceUser.bank_country||sourceUser.country||'MA').trim().toUpperCase();
      const sourceIsDubai=/^(AE|UAE)$/.test(sourceCountry);

      issuerCountry=String(req.body.issuerCountry||sourceCountry).trim();
      senderBankName=String(req.body.issuerBankName||(
        sourceIsDubai?'Dubai Islamic Bank (DIB)':'Banque Islamique de Développement'
      )).trim();
      senderBankAddress=String(req.body.issuerBankAddress||(
        sourceIsDubai
          ? 'Head Office Building 2, Al Maktoum Road, Opposite DNATA, Deira, P.O. Box 1080, Dubai, United Arab Emirates'
          : '10, Avenue du Développement, Casablanca, Maroc'
      )).trim();
      senderBankBic=String(req.body.issuerBankBic||'').trim();
      senderDisplayName=String(req.body.senderDisplayName||'').trim();

      if(!issuerCountry||!senderBankName||!senderBankAddress){
        return res.status(400).json({error:'ISSUER_BANK_FIELDS_REQUIRED'});
      }
      // Ces deux champs restent les coordonnées réelles du compte client.
      senderRib=[sourceUser.rib_account_number,sourceUser.rib_key].filter(Boolean).join('');
      senderIban=String(sourceUser.iban||'').trim();
    }
    const now=new Date().toISOString();

    const insertValues=[
      'admin',sourceUser?.id||null,sourceIndependentAccountId,adminId,
      independentSource?.holder||'',independentSource?.reference||'',
      independentSource?.country||'',independentSource?.bank_name||'',
      independentSource?.bank_address||'',independentSource?.currency||'',
      independentSource?.holder_email||'',independentSource?.holder_phone||'',
      independentSource?.holder_address||'',independentSource?.swift||'',
      independentSource?.iban||'',independentSource?.rib||'',
      beneficiaryName,beneficiaryCountry,beneficiaryBankDetailsJson,bankName,bankAddress,bic,
      accountNo,iban,bic,amountCents,currency,reason,beneficiaryEmail,beneficiaryPhone,
      notificationMethod,notificationLanguage,issuerCountry,senderBankAddress,senderBankName,
      senderBankAddress,senderBankBic,senderRib,senderIban,'pending_verification',conditionText,0,
      '','','',issuerCountry,senderDisplayName,senderBankRib,
      senderBankTransitNumber,senderBankInstitutionNumber,senderBankAccountNumber,now,now
    ];

    const insertColumns=[
      'source_type','source_user_id','source_independent_account_id','source_admin_id',
      'source_independent_holder','source_independent_reference','source_independent_country',
      'source_independent_bank_name',      'source_independent_bank_address','source_independent_currency',
      'source_independent_holder_email','source_independent_holder_phone',
      'source_independent_holder_address','source_independent_swift',
      'source_independent_iban','source_independent_rib',
      'beneficiary_name','beneficiary_country','beneficiary_bank_details',
      'bank_name','bank_address','bank_bic','account_no','iban','bic','amount_cents','currency','reason',
      'beneficiary_email','beneficiary_phone','notification_method','notification_language',
      'bank_origin_country','bank_origin_address','sender_bank_name','sender_bank_address',
      'sender_bank_bic','sender_rib','sender_iban','status','condition_text','condition_completed',
      'provider','provider_transfer_id','provider_status','sender_bank_country',
      'sender_display_name','sender_bank_rib','sender_bank_transit_number',
      'sender_bank_institution_number','sender_bank_account_number','created_at','updated_at'
    ];

    if(insertColumns.length!==insertValues.length){
      throw new Error('Nombre de colonnes et de valeurs incohérent.');
    }

    const result=db.prepare(
      `INSERT INTO external_transfers(${insertColumns.join(',')}) VALUES(${insertColumns.map(()=>'?').join(',')})`
    ).run(...insertValues);

    createTransferTracking({type:'external',transferId:Number(result.lastInsertRowid),userId:sourceUser?.id||null,email:sourceUser?.email||(notificationMethod==='email'?beneficiaryEmail:''),name:sourceUser?.name||beneficiaryName,language:notificationLanguage,reference:'EXT-'+String(result.lastInsertRowid).padStart(8,'0'),status:'En cours de traitement'});
    res.json({
      ok:true,
      transferId:result.lastInsertRowid,
      status:'pending_verification',
      sourceAccount:{
        id:sourceUser?.id||sourceIndependentAccountId,
        name:sourceUser?.name||independentSource?.holder
      }
    });

  }catch(error){

    console.error('Erreur création virement externe admin:',{
      message:error?.message,code:error?.code,stack:error?.stack
    });

    res.status(500).json({
      error:'ADMIN_EXTERNAL_TRANSFER_CREATE_FAILED'
    });

  }
});


app.delete('/api/admin/external-transfers/:id',adminAuth,(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:'INVALID_TRANSFER_ID'});
  try{
    const removeTransfer=db.transaction(()=>{
      const transfer=db.prepare('SELECT * FROM external_transfers WHERE id=?').get(id);
      if(!transfer) throw new Error('EXTERNAL_TRANSFER_NOT_FOUND');
      if(transfer.status==='completed'&&!transfer.source_independent_account_id) throw new Error('COMPLETED_TRANSFER_LOCKED');
      if(transfer.status==='processing') throw new Error('TRANSFER_DEBIT_NOT_REGULARIZED');
      if(transfer.source_independent_account_id){
        db.prepare(`DELETE FROM transfer_tracking WHERE transfer_type='external' AND transfer_id=?`).run(id);
      }else{
        db.prepare(`
          INSERT INTO admin_deleted_records(record_type,record_id,record_json,deleted_by,deleted_at)
          VALUES(?,?,?,?,?)
        `).run('external_transfer',id,JSON.stringify(transfer),'admin',now());
      }
      db.prepare('DELETE FROM external_transfers WHERE id=?').run(id);
    });
    removeTransfer();
    return res.json({ok:true});
  }catch(e){
    if(e.message==='EXTERNAL_TRANSFER_NOT_FOUND') return res.status(404).json({error:e.message});
    if(e.message==='COMPLETED_TRANSFER_LOCKED') return res.status(409).json({error:e.message});
    if(e.message==='TRANSFER_DEBIT_NOT_REGULARIZED') return res.status(409).json({error:e.message});
    console.error('ADMIN_EXTERNAL_TRANSFER_DELETE_FAILED',e);
    return res.status(500).json({error:'ADMIN_EXTERNAL_TRANSFER_DELETE_FAILED'});
  }
});

app.patch('/api/admin/external-transfers/:id',adminAuth,(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:'INVALID_TRANSFER_ID'});
  const fields=['beneficiary_name','beneficiary_country','bank_name','bank_address','iban','account_no','bic','bank_origin_country','bank_origin_address','sender_bank_name','sender_bank_address','sender_bank_bic','sender_bank_country','sender_bank_transit_number','sender_bank_institution_number','sender_bank_account_number','sender_bank_rib','sender_iban','sender_display_name','reason','condition_text','notification_language'];
  const input=req.body||{};
  const values={};
  for(const key of fields){
    if(input[key]!==undefined){
      if(typeof input[key]!=='string' && input[key]!==null) return res.status(400).json({error:'INVALID_FIELD',field:key});
      values[key]=String(input[key]??'').trim();
    }
  }
  if(values.notification_language!==undefined && !['fr','en','ar'].includes(values.notification_language)) return res.status(400).json({error:'INVALID_NOTIFICATION_LANGUAGE'});
  if(!Object.keys(values).length) return res.status(400).json({error:'NO_FIELDS_TO_UPDATE'});
  try{
    const existing=db.prepare('SELECT * FROM external_transfers WHERE id=?').get(id);
    if(!existing) return res.status(404).json({error:'EXTERNAL_TRANSFER_NOT_FOUND'});
    const candidate={...existing,...values};
    if(!String(candidate.beneficiary_name||'').trim())return res.status(400).json({error:'BENEFICIARY_NAME_REQUIRED'});
    if(!String(candidate.beneficiary_country||'').trim())return res.status(400).json({error:'BENEFICIARY_COUNTRY_REQUIRED'});
    if(!String(candidate.bank_name||'').trim())return res.status(400).json({error:'BANK_NAME_REQUIRED'});
    if(!String(candidate.bank_address||'').trim())return res.status(400).json({error:'BANK_ADDRESS_REQUIRED'});
    const bankCheck=validateExternalBankDetails({accountNo:candidate.account_no,iban:candidate.iban,bic:candidate.bic});
    if(!bankCheck.ok)return res.status(400).json({error:bankCheck.error});
    if(candidate.source_independent_account_id){
      const sourceBank=String(candidate.sender_bank_name||candidate.source_independent_bank_name||'').trim();
      const sourceCountry=String(candidate.sender_bank_country||candidate.source_independent_country||'').trim();
      if(!sourceBank||!sourceCountry||!String(candidate.sender_bank_address||candidate.source_independent_bank_address||'').trim()||!String(candidate.sender_display_name||candidate.source_independent_holder||'').trim())
        return res.status(400).json({error:'ISSUER_BANK_FIELDS_REQUIRED'});
      const published=publishedBankAccountFormat(sourceCountry,sourceBank);
      if(published){
        const check=validatePublishedBankAccountDetails(sourceCountry,sourceBank,{
          transit_number:candidate.sender_bank_transit_number,
          institution_number:candidate.sender_bank_institution_number,
          account_number:candidate.sender_bank_account_number,
          local_bic:candidate.sender_bank_bic
        });
        if(!check.ok)return res.status(400).json({error:check.error});
      }
    }
    const columns=Object.keys(values);
    db.prepare('UPDATE external_transfers SET '+columns.map(k=>k+'=?').join(',')+',updated_at=? WHERE id=?')
      .run(...columns.map(k=>values[k]),now(),id);
    return res.json({ok:true,transfer:db.prepare('SELECT * FROM external_transfers WHERE id=?').get(id)});
  }catch(e){
    console.error('ADMIN_EXTERNAL_TRANSFER_UPDATE_FAILED',e);
    return res.status(500).json({error:'ADMIN_EXTERNAL_TRANSFER_UPDATE_FAILED'});
  }
});

app.patch('/api/admin/external-transfers/:id/status',adminAuth,(req,res)=>{
  try{

    const transferId=Number(req.params.id);
    const nextStatus=String(req.body.status||'').trim().toLowerCase();
    const provider=String(req.body.provider||'').trim();
    const providerTransferId=String(req.body.providerTransferId||'').trim();
    const providerStatus=String(req.body.providerStatus||'').trim();

    if(!Number.isInteger(transferId) || transferId<=0){
      return res.status(400).json({
        error:'INVALID_TRANSFER_ID'
      });
    }

    if(!['verified','processing','completed','failed','cancelled'].includes(nextStatus)){
      return res.status(400).json({
        error:'INVALID_EXTERNAL_TRANSFER_STATUS'
      });
    }

    const transfer=db.prepare(`
      SELECT *
      FROM external_transfers
      WHERE id=?
    `).get(transferId);

    if(!transfer){
      return res.status(404).json({
        error:'EXTERNAL_TRANSFER_NOT_FOUND'
      });
    }

    const currentStatus=String(transfer.status||'');

    const allowed={
      pending_verification:['verified','failed','cancelled'],
      verified:['processing','failed','cancelled'],
      processing:['completed','failed','cancelled'],
      completed:[],
      failed:[],
      cancelled:[]
    };

    if(!allowed[currentStatus] ||
       !allowed[currentStatus].includes(nextStatus)){
      return res.status(409).json({
        error:'INVALID_STATUS_TRANSITION',
        currentStatus,
        nextStatus
      });
    }

    const nowValue=now();

    const processTransfer=db.transaction(()=>{

      if(nextStatus==='verified'){

        const verifiedUpdate=db.prepare(`
          UPDATE external_transfers
          SET status='verified',
              condition_completed=1,
              provider=?,
              provider_transfer_id=?,
              provider_status=?,
              updated_at=?
          WHERE id=?
            AND status='pending_verification'
        `).run(
          provider,
          providerTransferId,
          providerStatus,
          nowValue,
          transferId
        );

        if(verifiedUpdate.changes!==1){
          const error=new Error('EXTERNAL_TRANSFER_STATUS_CHANGED');
          error.code='EXTERNAL_TRANSFER_STATUS_CHANGED';
          throw error;
        }

      }else if(nextStatus==='processing'){

        if(transfer.source_independent_account_id){
          const account=db.prepare(`
            SELECT id,balance_cents,status,archived_at,currency
            FROM independent_accounts
            WHERE id=?
          `).get(transfer.source_independent_account_id);
          if(!account||account.archived_at||account.status!=='active'){
            const error=new Error('SOURCE_ACCOUNT_NOT_ACTIVE');
            error.code='SOURCE_ACCOUNT_NOT_ACTIVE';
            throw error;
          }
          if(String(account.currency).toUpperCase()!==String(transfer.currency).toUpperCase()||
             String(transfer.source_independent_currency).toUpperCase()!==String(transfer.currency).toUpperCase()){
            const error=new Error('SOURCE_CURRENCY_MISMATCH');
            error.code='SOURCE_CURRENCY_MISMATCH';
            throw error;
          }
          if(account.balance_cents<transfer.amount_cents){
            const error=new Error('INSUFFICIENT_BALANCE');
            error.code='INSUFFICIENT_BALANCE';
            throw error;
          }
          const newBalance=account.balance_cents-transfer.amount_cents;
          const debit=db.prepare(`
            UPDATE independent_accounts
            SET balance_cents=?,updated_at=?
            WHERE id=? AND balance_cents>=? AND status='active' AND archived_at IS NULL
          `).run(newBalance,nowValue,account.id,transfer.amount_cents);
          if(debit.changes!==1){
            const error=new Error('INSUFFICIENT_BALANCE');
            error.code='INSUFFICIENT_BALANCE';
            throw error;
          }
          db.prepare(`
            INSERT INTO independent_account_movements(
              account_id,kind,amount_cents,description,balance_after_cents,created_at,created_by
            ) VALUES(?,'debit',?,?,?,?,?)
          `).run(account.id,transfer.amount_cents,'Virement externe #'+transfer.id,newBalance,nowValue,req.session.adminId||null);
        }else{
          const sourceUser=db.prepare(`
            SELECT id,name,balance_cents
            FROM users
            WHERE id=?
          `).get(transfer.source_user_id);

          if(!sourceUser){
            const error=new Error('SOURCE_ACCOUNT_NOT_FOUND');
            error.code='SOURCE_ACCOUNT_NOT_FOUND';
            throw error;
          }

          if(sourceUser.balance_cents < transfer.amount_cents){
            const error=new Error('INSUFFICIENT_BALANCE');
            error.code='INSUFFICIENT_BALANCE';
            throw error;
          }

          const newBalance=
            sourceUser.balance_cents-transfer.amount_cents;

          db.prepare(`
            UPDATE users
            SET balance_cents=?
            WHERE id=?
          `).run(
            newBalance,
            sourceUser.id
          );

          db.prepare(`
            INSERT INTO transactions(
              user_id,
              kind,
              label,
              amount_cents,
              balance_after_cents,
              created_at
            )
            VALUES(?,?,?,?,?,?)
          `).run(
            sourceUser.id,
            'debit',
            'Virement bancaire externe #'+transfer.id,
            -transfer.amount_cents,
            newBalance,
            nowValue
          );
        }

        const processingUpdate=db.prepare(`
          UPDATE external_transfers
          SET status='processing',
              provider=?,
              provider_transfer_id=?,
              provider_status=?,
              updated_at=?
          WHERE id=?
            AND status='verified'
        `).run(
          provider,
          providerTransferId,
          providerStatus,
          nowValue,
          transferId
        );

        if(processingUpdate.changes!==1){
          const error=new Error('EXTERNAL_TRANSFER_STATUS_CHANGED');
          error.code='EXTERNAL_TRANSFER_STATUS_CHANGED';
          throw error;
        }

      }else if(nextStatus==='completed'){

     const completedUpdate=db.prepare(`
  UPDATE external_transfers
  SET status='completed',
      provider=?,
      provider_transfer_id=?,
      provider_status=?,
      completed_at=?,
      updated_at=?
  WHERE id=?
    AND status='processing'
`).run(
  provider,
  providerTransferId,
  providerStatus || 'completed',
  nowValue,
  nowValue,
  transferId
);

if(completedUpdate.changes!==1){
  const error=new Error('EXTERNAL_TRANSFER_STATUS_CHANGED');
  error.code='EXTERNAL_TRANSFER_STATUS_CHANGED';
  throw error;
}   
      }else if(nextStatus==='failed' || nextStatus==='cancelled'){

        if(currentStatus==='processing'){

          if(transfer.source_independent_account_id){
            const account=db.prepare(`
              SELECT id,balance_cents
              FROM independent_accounts
              WHERE id=?
            `).get(transfer.source_independent_account_id);
            if(!account){
              const error=new Error('SOURCE_ACCOUNT_NOT_FOUND');
              error.code='SOURCE_ACCOUNT_NOT_FOUND';
              throw error;
            }
            const newBalance=account.balance_cents+transfer.amount_cents;
            const credit=db.prepare(`
              UPDATE independent_accounts
              SET balance_cents=?,updated_at=?
              WHERE id=?
            `).run(newBalance,nowValue,account.id);
            if(credit.changes!==1){
              const error=new Error('SOURCE_ACCOUNT_NOT_FOUND');
              error.code='SOURCE_ACCOUNT_NOT_FOUND';
              throw error;
            }
            db.prepare(`
              INSERT INTO independent_account_movements(
                account_id,kind,amount_cents,description,balance_after_cents,created_at,created_by
              ) VALUES(?,'credit',?,?,?,?,?)
            `).run(account.id,transfer.amount_cents,'Remboursement virement externe #'+transfer.id,newBalance,nowValue,req.session.adminId||null);
          }else{
            const sourceUser=db.prepare(`
              SELECT id,name,balance_cents
              FROM users
              WHERE id=?
            `).get(transfer.source_user_id);

            if(!sourceUser){
              const error=new Error('SOURCE_ACCOUNT_NOT_FOUND');
              error.code='SOURCE_ACCOUNT_NOT_FOUND';
              throw error;
            }

            const newBalance=
              sourceUser.balance_cents+transfer.amount_cents;

            db.prepare(`
              UPDATE users
              SET balance_cents=?
              WHERE id=?
            `).run(
              newBalance,
              sourceUser.id
            );

            db.prepare(`
              INSERT INTO transactions(
                user_id,
                kind,
                label,
                amount_cents,
                balance_after_cents,
                created_at
              )
              VALUES(?,?,?,?,?,?)
            `).run(
              sourceUser.id,
              'credit',
              'Remboursement virement externe #'+transfer.id,
              transfer.amount_cents,
              newBalance,
              nowValue
            );
          }

        }

        const failedUpdate=db.prepare(`
          UPDATE external_transfers
          SET status=?,
              provider=?,
              provider_transfer_id=?,
              provider_status=?,
              updated_at=?
          WHERE id=?
            AND status=?
        `).run(
          nextStatus,
          provider,
          providerTransferId,
          providerStatus || nextStatus,
          nowValue,
          transferId,
          currentStatus
        );

        if(failedUpdate.changes!==1){
          const error=new Error('EXTERNAL_TRANSFER_STATUS_CHANGED');
          error.code='EXTERNAL_TRANSFER_STATUS_CHANGED';
          throw error;
        }

      }

    });

    processTransfer.immediate();

    const updated=db.prepare(`
      SELECT *
      FROM external_transfers
      WHERE id=?
    `).get(transferId);

    const tracking=db.prepare("SELECT * FROM transfer_tracking WHERE transfer_type='external' AND transfer_id=?").get(transferId);
    if(tracking && tracking.status!==updated.status){
      db.prepare('UPDATE transfer_tracking SET status=?,updated_at=? WHERE id=?').run(updated.status,now(),tracking.id);
      notifyTrackingStatus(tracking,updated.status);
    }

    res.json({
      ok:true,
      transfer:updated
    });

  }catch(error){

    console.error(
      'Erreur traitement virement externe:',
      error
    );

    if(error.code==='SOURCE_ACCOUNT_NOT_FOUND'){
      return res.status(404).json({
        error:'SOURCE_ACCOUNT_NOT_FOUND'
      });
    }

    if(error.code==='SOURCE_ACCOUNT_NOT_ACTIVE'){
      return res.status(409).json({
        error:'SOURCE_ACCOUNT_NOT_ACTIVE'
      });
    }

    if(error.code==='SOURCE_CURRENCY_MISMATCH'){
      return res.status(409).json({
        error:'SOURCE_CURRENCY_MISMATCH'
      });
    }

    if(error.code==='INSUFFICIENT_BALANCE'){
      return res.status(400).json({
        error:'INSUFFICIENT_BALANCE'
      });
    }

    if(error.code==='EXTERNAL_TRANSFER_STATUS_CHANGED'){
      return res.status(409).json({
        error:'EXTERNAL_TRANSFER_STATUS_CHANGED'
      });
    }

    res.status(500).json({
      error:'EXTERNAL_TRANSFER_STATUS_UPDATE_FAILED'
    });

  }
});

app.post('/api/admin/incoming-transfers',adminAuth,(req,res)=>{
  const userId=Number(req.body.userId);
  const amountCents=parseCents(req.body.amount);
  const senderName=String(req.body.senderName||'').trim();
  const reference=String(req.body.reference||'').trim();
  const conditionType=String(req.body.conditionType||'manual').trim();
  const conditionText=String(
    req.body.conditionText||
    'Validation requise pour cet exemple de démonstration.'
  ).trim();

  if(
    !Number.isInteger(userId) ||
    !senderName ||
    !Number.isFinite(amountCents) ||
    amountCents<=0
  ){
    return res.status(400).json({error:'INVALID_FIELDS'});
  }

  const user=db.prepare(`
    SELECT id,name,email,notification_language
    FROM users
    WHERE id=?
  `).get(userId);

  if(!user){
    return res.status(404).json({error:'USER_NOT_FOUND'});
  }

  const result=db.prepare(`
    INSERT INTO incoming_transfers
    (
      user_id,
      sender_name,
      reference,
      amount_cents,
      condition_type,
      condition_text,
      status,
      created_at
    )
    VALUES(?,?,?,?,?,?,?,?)
  `).run(
    userId,
    senderName,
    reference,
    amountCents,
    conditionType,
    conditionText,
    'pending',
    now()
  );
  createTransferTracking({type:'incoming',transferId:Number(result.lastInsertRowid),userId:user.id,email:user.email,name:user.name,language:user.notification_language,reference:reference||('INC-'+String(result.lastInsertRowid).padStart(8,'0')),status:'En cours de traitement'});
if(user.email){

  sendTransactionEmail({

    to:user.email,

    name:user.name,

    subject:'Nouveau virement entrant en attente de validation',

    title:'🔒 Virement entrant',
        showBalance:false,


    message:
      'Un virement entrant de ' +
      senderName +
      ' d’un montant de ' +
      (amountCents / 100).toFixed(2) +
      ' USD a été enregistré sur votre compte. ' +
      'Les fonds sont actuellement en attente du justificatif demandé et de la validation. ' +
      '<br><br><strong>Justificatif demandé :</strong> ' +
      conditionText,

    amountCents:amountCents,

    balanceCents:(
      db.prepare(
        'SELECT balance_cents FROM users WHERE id=?'
      ).get(userId).balance_cents
    ),
language:user.notification_language || 'fr'
  });

}
  res.json({
    ok:true,
    id:result.lastInsertRowid,
    status:'pending'
  });
});


app.delete('/api/admin/incoming-transfers/:id',adminAuth,(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:'INVALID_TRANSFER_ID'});
  try{
    const remove=db.transaction(()=>{
      const row=db.prepare('SELECT * FROM incoming_transfers WHERE id=?').get(id);
      if(!row) throw new Error('INCOMING_TRANSFER_NOT_FOUND');
      db.prepare('INSERT INTO admin_deleted_records(record_type,record_id,record_json,deleted_by,deleted_at) VALUES(?,?,?,?,?)')
        .run('incoming_transfer',id,JSON.stringify(row),'admin',now());
      db.prepare('DELETE FROM incoming_transfers WHERE id=?').run(id);
    });
    remove();
    return res.json({ok:true});
  }catch(e){
    if(e.message==='INCOMING_TRANSFER_NOT_FOUND') return res.status(404).json({error:e.message});
    console.error('ADMIN_INCOMING_TRANSFER_DELETE_FAILED',e);
    return res.status(500).json({error:'ADMIN_INCOMING_TRANSFER_DELETE_FAILED'});
  }
});

app.delete('/api/admin/users/:userId/transactions/:transactionId',adminAuth,(req,res)=>{
  const userId=Number(req.params.userId), transactionId=Number(req.params.transactionId);
  if(!Number.isInteger(userId)||userId<1||!Number.isInteger(transactionId)||transactionId<1)
    return res.status(400).json({error:'INVALID_TRANSACTION_ID'});
  try{
    const remove=db.transaction(()=>{
      const row=db.prepare('SELECT * FROM transactions WHERE id=? AND user_id=?').get(transactionId,userId);
      if(!row) throw new Error('TRANSACTION_NOT_FOUND');
      db.prepare('INSERT INTO admin_deleted_records(record_type,record_id,record_json,deleted_by,deleted_at) VALUES(?,?,?,?,?)')
        .run('internal_transaction',transactionId,JSON.stringify(row),'admin',now());
      db.prepare('DELETE FROM transactions WHERE id=? AND user_id=?').run(transactionId,userId);
    });
    remove();
    return res.json({ok:true});
  }catch(e){
    if(e.message==='TRANSACTION_NOT_FOUND') return res.status(404).json({error:e.message});
    console.error('ADMIN_INTERNAL_TRANSACTION_DELETE_FAILED',e);
    return res.status(500).json({error:'ADMIN_INTERNAL_TRANSACTION_DELETE_FAILED'});
  }
});

app.get('/api/admin/incoming-transfers',adminAuth,(req,res)=>{
  const rows=db.prepare(`
    SELECT
      it.*,
      u.name AS user_name,
      u.email AS user_email
    FROM incoming_transfers it
    JOIN users u ON u.id=it.user_id
    ORDER BY it.id DESC
  `).all();

  res.json(rows.map(row=>{
    const attestation=prepareIncomingJustificationAttestation({
      ...row,
      beneficiary_user_id:row.user_id,
      beneficiary_name:row.user_name
    });

    return {
      ...row,
      account_no:'VB-'+String(row.user_id).padStart(8,'0'),
      can_generate_justification_attestation:!attestation.error
    };
  }));
});

function isExplicitJustificationRequest(value){
  const text=String(value||'').trim();
  if(!text) return false;

  const normalized=text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'')
    .toLowerCase();
  const mentionsDocuments=/\b(?:justificatifs?|pieces?(?:\s+justificatives?)?|documents?|preuves?|supporting\s+documents?|documentation|evidence)\b/u.test(normalized) ||
    /(?:مستندات?|وثائق|إثباتات?)/u.test(text);
  const requestsDocuments=/\b(?:fournir|fournissez|transmettre|transmettez|joindre|joignez|presenter|presentez|soumettre|soumettez|requis(?:e|es|s)?|obligatoires?|provide|submit|attach|send|supply|must|required|please)\b/u.test(normalized) ||
    /(?:يرجى|يجب|تقديم|إرفاق|ارفق|مطلوب)/u.test(text);
  const negatesRequest=/\b(?:aucun(?:e)?|sans|pas\s+de|non\s+requis|non\s+obligatoire|not\s+required|no\s+need|not\s+needed|not\s+necessary|do\s+not|does\s+not\s+require)\b/u.test(normalized) ||
    /(?:لا\s+حاجة|غير\s+مطلوب|لا\s+يلزم|بدون)/u.test(text);

  return mentionsDocuments && requestsDocuments && !negatesRequest;
}

function prepareIncomingJustificationAttestation(transfer){
  if(transfer?.status!=='pending'){
    return {error:'INCOMING_TRANSFER_NOT_PENDING'};
  }

  if(!isExplicitJustificationRequest(transfer.condition_text)){
    return {error:'INCOMING_TRANSFER_NOT_AWAITING_JUSTIFICATION'};
  }

  const createdAt=transfer.created_at ? new Date(transfer.created_at) : null;
  const amountCents=Number(transfer.amount_cents);
  const beneficiaryId=Number(transfer.beneficiary_user_id);
  const beneficiaryName=String(transfer.beneficiary_name||'').trim();

  if(!createdAt || Number.isNaN(createdAt.getTime()) ||
     !Number.isSafeInteger(amountCents) || amountCents<=0 ||
     !Number.isSafeInteger(beneficiaryId) || beneficiaryId<=0 ||
     !beneficiaryName){
    return {error:'INCOMING_TRANSFER_ATTESTATION_DATA_INCOMPLETE'};
  }

  return {
    transfer:{
      id:Number(transfer.id),
      status:transfer.status,
      sender_name:String(transfer.sender_name||'').trim(),
      beneficiary_name:beneficiaryName,
      beneficiary_account_no:String(transfer.beneficiary_account_no||'').trim(),
      reference:String(transfer.reference||'').trim(),
      amount_cents:amountCents,
      created_at:createdAt.toISOString(),
      condition_text:String(transfer.condition_text)
    }
  };
}

async function generateIncomingJustificationAttestationPdf(transfer){
  const doc=new PDFDocument({size:'A4',margin:45});
  const chunks=[];
  doc.on('data',chunk=>chunks.push(chunk));

  const finished=new Promise((resolve,reject)=>{
    doc.once('end',()=>resolve(Buffer.concat(chunks)));
    doc.once('error',reject);
  });

  const fontPath=path.join(__dirname,'fonts','NotoSansArabic[wdth,wght].ttf');
  const logoPath=path.join(__dirname,'IMG_4145.jpeg');
  if(fs.existsSync(logoPath)){
    doc.image(logoPath,235,35,{fit:[125,70]});
    doc.y=115;
  }

  doc.font(fontPath).fillColor('#073d34').fontSize(18)
    .text('ATTESTATION DE VIREMENT BLOQUÉ',{align:'center'});
  doc.moveDown(0.8);
  const statusTop=doc.y;
  doc.roundedRect(45,statusTop,505,34,5)
    .fillAndStroke('#fff3d6','#a66a00');
  doc.fillColor('#7a4e00').fontSize(14)
    .text('EN ATTENTE DE JUSTIFICATION',55,statusTop+9,{width:485,align:'center'});
  doc.y=statusTop+48;
  doc.fillColor('#222').fontSize(10);

  function field(label,value){
    doc.font(fontPath).fontSize(10).fillColor('#222')
      .text(`${label} : ${String(value)}`,{width:505});
    doc.moveDown(0.35);
  }

  const createdAt=new Date(transfer.created_at).toLocaleString('fr-FR',{
    timeZone:'UTC',
    timeZoneName:'short'
  });
  const amount=(transfer.amount_cents/100).toLocaleString('fr-FR',{
    minimumFractionDigits:2,
    maximumFractionDigits:2
  }).replace(/[\u00A0\u202F]/g,' ');

  field('Date de création enregistrée',createdAt);
  if(transfer.reference){
    field('Référence enregistrée',transfer.reference);
  }
  field('Montant',`${amount} USD`);
  field('Devise','USD, conformément au parcours ; la devise n’est pas enregistrée sur cette ligne de virement.');
  field('Titulaire du compte bénéficiaire',transfer.beneficiary_name);
  if(transfer.beneficiary_account_no){
    field('Compte bénéficiaire enregistré',transfer.beneficiary_account_no);
  }
  if(transfer.sender_name){
    field('Expéditeur enregistré',transfer.sender_name);
  }
  field('Motif de l’opération','Non renseigné dans les données du virement.');

  doc.moveDown(0.5);
  const boxX=45;
  const boxWidth=505;
  const textX=57;
  const textWidth=481;
  const condition=transfer.condition_text;
  const conditionHeight=doc.heightOfString(condition,{width:textWidth,fontSize:10,lineGap:3});
  const boxHeight=conditionHeight+48;
  const bottomLimit=doc.page.height-doc.page.margins.bottom;
  if(doc.y+boxHeight>bottomLimit && boxHeight<doc.page.height-doc.page.margins.top-doc.page.margins.bottom){
    doc.addPage();
  }
  const boxTop=doc.y;
  doc.roundedRect(boxX,boxTop,boxWidth,boxHeight,5)
    .fillAndStroke('#f3f7f5','#087f68');
  doc.font(fontPath).fillColor('#073d34').fontSize(12)
    .text('JUSTIFICATIFS À FOURNIR',textX,boxTop+10,{width:textWidth});
  doc.font(fontPath).fillColor('#222').fontSize(10)
    .text(condition,textX,boxTop+31,{width:textWidth,lineGap:3});
  doc.y=boxTop+boxHeight+14;

  doc.roundedRect(45,doc.y,505,58,5)
    .fillAndStroke('#fff7f7','#a32727');
  doc.font(fontPath).fillColor('#8a2020').fontSize(10)
    .text('Ce virement n’est pas confirmé comme exécuté. Sa suite dépend de l’examen des justificatifs.',57,doc.y+12,{width:481,align:'center'});

  doc.end();
  return finished;
}

app.get('/api/admin/incoming-transfers/:id/pdf',adminAuth,async(req,res)=>{
  try{
    const id=Number(req.params.id);

    if(!Number.isSafeInteger(id) || id<=0){
      return res.status(400).json({error:'INVALID_TRANSFER_ID'});
    }

    const transfer=db.prepare(`
      SELECT
        it.id,
        it.sender_name,
        it.reference,
        it.amount_cents,
        it.status,
        it.created_at,
        it.validated_at,
        u.name AS beneficiary_name
      FROM incoming_transfers it
      JOIN users u ON u.id=it.user_id
      WHERE it.id=?
    `).get(id);

    if(!transfer){
      return res.status(404).json({error:'INCOMING_TRANSFER_NOT_FOUND'});
    }

    if(!['pending','available'].includes(transfer.status)){
      return res.status(409).json({error:'INCOMING_TRANSFER_NOT_AVAILABLE'});
    }

    const isValidated=transfer.status==='available';
    const stampPath=path.join(__dirname,'cachets_final.png');

    if(!fs.existsSync(stampPath)){
      return res.status(500).json({error:'ATTESTATION_STAMP_MISSING'});
    }

    const amountCents=Number(transfer.amount_cents);
    const amount=Number.isFinite(amountCents)
      ? (amountCents/100).toLocaleString('fr-FR',{
          minimumFractionDigits:2,
          maximumFractionDigits:2
        })
      : '—';

    const dateValue=isValidated
      ? (transfer.validated_at || transfer.created_at)
      : transfer.created_at;

    const dateObject=dateValue ? new Date(dateValue) : null;
    const date=dateObject && !Number.isNaN(dateObject.getTime())
      ? dateObject.toLocaleString('fr-FR')
      : '—';

    const filename=isValidated
      ? `attestation-virement-${transfer.id}.pdf`
      : `virement-en-attente-${transfer.id}.pdf`;

    const pdfBuffer=await new Promise((resolve,reject)=>{
      const pdf=new PDFDocument({size:'A4',margin:50});
      const chunks=[];
      let settled=false;

      const fail=error=>{
        if(settled) return;
        settled=true;
        reject(error);
      };

      pdf.on('data',chunk=>chunks.push(chunk));
      pdf.once('error',fail);
      pdf.once('end',()=>{
        if(settled) return;
        settled=true;
        resolve(Buffer.concat(chunks));
      });

      try{
        pdf.font(path.join(__dirname,'fonts','NotoSansArabic[wdth,wght].ttf'));

        pdf.fontSize(isValidated ? 20 : 18)
          .fillColor('#073d34')
          .text(
            isValidated
              ? 'ATTESTATION DE VIREMENT'
              : 'VIREMENT EN ATTENTE DE VALIDATION',
            {underline:true}
          );

        pdf.moveDown(1.5);
        pdf.fontSize(12).fillColor('#17211e');

        const fields=[
          ['Identifiant',String(transfer.id)],
          ['Bénéficiaire',transfer.beneficiary_name || '—'],
          ['Expéditeur',transfer.sender_name || '—'],
          ['Montant',`${amount} USD`],
          ['Référence',transfer.reference || '—'],
          [
            isValidated ? 'Date de validation' : 'Date de création',
            date
          ],
          [
            'Statut',
            isValidated
              ? 'Virement validé'
              : 'En attente de validation'
          ]
        ];

        for(const [label,value] of fields){
          pdf.fontSize(12).text(`${label} : ${String(value)}`);
          pdf.moveDown(0.7);
        }

        const stampHeight=115;
        if(pdf.y+15+stampHeight>pdf.page.height-pdf.page.margins.bottom){
          pdf.addPage();
        }

        pdf.image(stampPath,55,pdf.y+15,{
          fit:[170,115],
          align:'center',
          valign:'center'
        });

        pdf.end();
      }catch(error){
        fail(error);
        pdf.destroy();
      }
    });

    if(res.destroyed) return;

    res.setHeader('Content-Type','application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`
    );

    return res.send(pdfBuffer);
  }catch(error){
    console.error('Erreur de génération du PDF du virement entrant:',error);

    if(res.headersSent || res.destroyed){
      if(!res.destroyed) res.destroy();
      return;
    }

    return res.status(500).json({error:'INCOMING_TRANSFER_PDF_FAILED'});
  }
});
app.get('/api/admin/incoming-transfers/:id/justification-pdf',adminAuth,async(req,res)=>{
  try{
    const id=Number(req.params.id);
    if(!Number.isSafeInteger(id) || id<=0){
      return res.status(400).json({error:'INVALID_TRANSFER_ID'});
    }

    const row=db.prepare(`
      SELECT
        it.id,
        it.user_id,
        it.sender_name,
        it.reference,
        it.amount_cents,
        it.condition_text,
        it.status,
        it.created_at,
        u.id AS beneficiary_user_id,
        u.name AS beneficiary_name,
        u.account_no AS beneficiary_account_no
      FROM incoming_transfers it
      LEFT JOIN users u ON u.id=it.user_id
      WHERE it.id=?
    `).get(id);

    if(!row){
      return res.status(404).json({error:'INCOMING_TRANSFER_NOT_FOUND'});
    }

    const prepared=prepareIncomingJustificationAttestation(row);
    if(prepared.error){
      const status=prepared.error==='INCOMING_TRANSFER_NOT_PENDING' ||
        prepared.error==='INCOMING_TRANSFER_NOT_AWAITING_JUSTIFICATION'
        ? 409
        : 422;
      return res.status(status).json({error:prepared.error});
    }

    const transfer=prepared.transfer;
    const pdf=await generateIncomingJustificationAttestationPdf(transfer);
    if(res.destroyed) return;

    res.setHeader('Content-Type','application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="attestation-virement-bloque-${transfer.id}.pdf"`
    );
    return res.send(pdf);
  }catch(error){
    console.error('Erreur de génération de l’attestation de justificatifs:',error);
    if(res.headersSent || res.destroyed){
      if(!res.destroyed) res.destroy();
      return;
    }
    return res.status(500).json({error:'INCOMING_JUSTIFICATION_PDF_FAILED'});
  }
});

app.post('/api/admin/incoming-transfers/:id/validate',adminAuth,(req,res)=>{
  const id=Number(req.params.id);

  try{
    const result=db.transaction(()=>{
      const incoming=db.prepare(`
        SELECT *
        FROM incoming_transfers
        WHERE id=?
      `).get(id);

      if(!incoming){
        throw new Error('NOT_FOUND');
      }

      if(incoming.status!=='pending'){
        throw new Error('ALREADY_PROCESSED');
      }

      const user=db.prepare(`
        SELECT balance_cents
        FROM users
        WHERE id=?
      `).get(incoming.user_id);

      if(!user){
        throw new Error('USER_NOT_FOUND');
      }

      const newBalance=
        user.balance_cents+incoming.amount_cents;

      db.prepare(`
        UPDATE users
        SET balance_cents=?
        WHERE id=?
      `).run(
        newBalance,
        incoming.user_id
      );

      db.prepare(`
        INSERT INTO transactions
        (
          user_id,
          kind,
          label,
          amount_cents,
          balance_after_cents,
          created_at
        )
        VALUES(?,?,?,?,?,?)
      `).run(
        incoming.user_id,
        'credit',
        'Virement sortant — '+incoming.sender_name,
        incoming.amount_cents,
        newBalance,
        now()
      );

      db.prepare(`
        UPDATE incoming_transfers
        SET status='available',
            validated_at=?
        WHERE id=?
      `).run(
        now(),
        id
      );

      return {
        balanceCents: newBalance,
        incoming
      };
    })();

    const incoming = result.incoming;

    const tracking=db.prepare("SELECT * FROM transfer_tracking WHERE transfer_type='incoming' AND transfer_id=?").get(id);
    if(tracking && tracking.status!=='available'){
      db.prepare('UPDATE transfer_tracking SET status=?,updated_at=? WHERE id=?').run('available',now(),tracking.id);
    }

    const client=db.prepare(`
  SELECT name,email,notification_language
  FROM users
  WHERE id=?
`).get(incoming.user_id);

    if(client && client.email){

      sendTransactionEmail({

        to:client.email,

        name:client.name,

        subject:'Virement sortant validé — fonds disponibles',

        title:'Virement sortant validé',

        message:
          'Le virement sortant de ' +
          incoming.sender_name +
          ' d’un montant de ' +
          (incoming.amount_cents / 100).toFixed(2) +
          ' USD a été validé. ' +
          'Les fonds sont maintenant disponibles sur votre compte.',

        amountCents:incoming.amount_cents,

        balanceCents:result.balanceCents,

language:client.notification_language || 'fr'


      });

    }

    res.json({
      ok:true,
      status:'available',
      balance_cents:result.balanceCents
    });

  }catch(e){
    if(e.message==='NOT_FOUND'){
      return res.status(404).json({
        error:'TRANSFER_NOT_FOUND'
      });
    }

    if(e.message==='ALREADY_PROCESSED'){
      return res.status(409).json({
        error:'ALREADY_PROCESSED'
      });
    }

    if(e.message==='USER_NOT_FOUND'){
      return res.status(404).json({
        error:'USER_NOT_FOUND'
      });
    }

    console.error(e);

    res.status(500).json({
      error:'VALIDATION_FAILED'
    });
  }
});
app.post('/api/admin/incoming-transfers/:id/cancel',adminAuth,(req,res)=>{
  const id=Number(req.params.id);

  const result=db.prepare(`
    UPDATE incoming_transfers
    SET status='cancelled'
    WHERE id=? AND status='pending'
  `).run(id);

  if(result.changes===0){
    const transfer=db.prepare(`
      SELECT id,status
      FROM incoming_transfers
      WHERE id=?
    `).get(id);

    if(!transfer){
      return res.status(404).json({
        error:'TRANSFER_NOT_FOUND'
      });
    }

    return res.status(409).json({
      error:'ALREADY_PROCESSED'
    });
  }

  const tracking=db.prepare("SELECT * FROM transfer_tracking WHERE transfer_type='incoming' AND transfer_id=?").get(id);
  if(tracking && tracking.status!=='cancelled'){
    db.prepare('UPDATE transfer_tracking SET status=?,updated_at=? WHERE id=?').run('cancelled',now(),tracking.id);
    notifyTrackingStatus(tracking,'cancelled');
  }

  res.json({
    ok:true,
    status:'cancelled'
  });
});


app.post('/api/admin/send-email',adminAuth,async (req,res)=>{
  try{
    if(!smtpTransport){
      return res.status(503).json({
        error:'EMAIL_SERVICE_NOT_CONFIGURED'
      });
    }

    const allowedSenders = [
      'assis@bid-developpement.com',
      'assistance@bid-developpement.com',
      'serviceclient@bid-developpement.com',
      'contactadministration@bid-developpement.com'
    ];
    const from = String(req.body.from || 'serviceclient@bid-developpement.com').trim();

    if (!allowedSenders.includes(from)) {
      return res.status(400).json({
        error: 'SENDER_EMAIL_NOT_ALLOWED'
      });
    }
    const to=String(req.body.to||'').trim();
    const subject=String(req.body.subject||'').trim();
    const message=String(req.body.message||'').trim();

    const rawAttachments = req.body.attachments ?? [];
    if (!Array.isArray(rawAttachments) || rawAttachments.length > 10) {
      return res.status(400).json({error:'INVALID_ATTACHMENTS'});
    }

    const allowedAttachment = /\.(pdf|jpe?g|png|webp|docx?|xlsx?|txt)$/i;
    const emailAttachments = [];
    let attachmentBytes = 0;

    for (const file of rawAttachments) {
      if (!file || typeof file.filename !== 'string' ||
          typeof file.content !== 'string' ||
          !allowedAttachment.test(file.filename) ||
          !/^[A-Za-z0-9+/]*={0,2}$/.test(file.content) ||
          file.content.length % 4 !== 0) {
        return res.status(400).json({error:'INVALID_ATTACHMENTS'});
      }

      const bytes = Buffer.from(file.content, 'base64');
      if (!bytes.length || bytes.toString('base64') !== file.content) {
        return res.status(400).json({error:'INVALID_ATTACHMENTS'});
      }

      attachmentBytes += bytes.length;
      if (attachmentBytes > 10 * 1024 * 1024) {
        return res.status(413).json({error:'ATTACHMENTS_TOO_LARGE'});
      }

      emailAttachments.push({
        filename: file.filename.replace(/[\\/\r\n]/g, '_'),
        content: file.content
      });
    }



    if(!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)){
      return res.status(400).json({
        error:'INVALID_EMAIL'
      });
    }

    if(!subject){
      return res.status(400).json({
        error:'SUBJECT_REQUIRED'
      });
    }

    if(!message){
      return res.status(400).json({
        error:'MESSAGE_REQUIRED'
      });
    }

    const result=await sendApplicationEmail({
      from,

      to:[to],
      subject:subject,
      text:message,
      ...(emailAttachments.length ? {attachments:emailAttachments} : {})
    });

    if(result.error){
      console.error('Resend email error:',result.error);

      return res.status(502).json({
        error:'EMAIL_SEND_FAILED'
      });
    }

    res.json({
      ok:true,
      id:result.messageId||null
    });

  }catch(e){
    console.error('External email error:',e);

    res.status(500).json({
      error:'EMAIL_SEND_FAILED'
    });
  }
});

app.get('/IMG_4145.jpeg',(req,res)=>{
  res.sendFile(path.join(__dirname,'IMG_4145.jpeg'));
});


const renderExternalTransferVerification=(req,res)=>{
  try{

    const orderNumber=String(req.params.orderNumber||'').trim().toUpperCase();

    const match=orderNumber.match(/^OV-(\d{8})$/);

    if(!match){
      return res.status(404).send(`
        <!doctype html>
        <html lang="fr">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <title>Vérification de l'ordre</title>
          <style>
            body{
              margin:0;
              font-family:Arial,sans-serif;
              background:#f3f7f5;
              color:#222;
            }
            .card{
              max-width:760px;
              margin:50px auto;
              background:white;
              padding:30px;
              border-radius:16px;
              box-shadow:0 8px 30px rgba(0,0,0,.08);
            }
            h1{
              color:#073d34;
              margin-top:0;
            }
            .
              color:#087f68;
              font-weight:700;
              margin-bottom:25px;
            }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>Ordre introuvable</h1>
            <div class=>Vérification de l’attestation de virement</div>
            <p>Le numéro d'ordre fourni n'est pas valide.</p>
          </div>
        </body>
        </html>
      `);
    }

    const transferId=Number(match[1]);

    const transfer=db.prepare(`
      SELECT
        et.*,
        u.name AS source_user_name,
        u.email AS source_user_email,
        u.iban AS source_user_iban,
        u.bank_country AS source_bank_country
      FROM external_transfers et
      LEFT JOIN users u
        ON u.id=et.source_user_id
      WHERE et.id=?
    `).get(transferId);

    if(!transfer){
      return res.status(404).send(`
        <!doctype html>
        <html lang="fr">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <title>Ordre introuvable</title>
          <style>
            body{
              margin:0;
              font-family:Arial,sans-serif;
              background:#f3f7f5;
              color:#222;
            }
            .card{
              max-width:760px;
              margin:50px auto;
              background:white;
              padding:30px;
              border-radius:16px;
              box-shadow:0 8px 30px rgba(0,0,0,.08);
            }
            h1{
              color:#073d34;
              margin-top:0;
            }
            .simulation{
              color:#087f68;
              font-weight:700;
              margin-bottom:25px;
            }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>Ordre introuvable</h1>
            <div class=>Vérification de l’attestation de virement</div>
            <p>Aucun ordre ne correspond à ce numéro.</p>
          </div>
        </body>
        </html>
      `);
    }

    const lang=['fr','en','ar'].includes(String(transfer.notification_language||'').toLowerCase()) ? String(transfer.notification_language).toLowerCase() : 'fr';
    const orderNumberDisplay='OV-'+String(transfer.id).padStart(8,'0');
    const independentSource=!!transfer.source_independent_account_id;
    const origin=String(independentSource?transfer.source_independent_country:transfer.sender_bank_country||transfer.bank_origin_country||transfer.source_bank_country||'').trim().toLowerCase();
    const isDubai=['ae','uae','united arab emirates','emirats arabes unis','emirates'].includes(origin)||/dubai|dubaï|الإمارات/.test(origin);
    const issuerBank=String(independentSource?transfer.sender_bank_name||transfer.source_independent_bank_name:transfer.sender_bank_name||(isDubai?(lang==='ar'?'بنك دبي الإسلامي':'Dubai Islamic Bank (DIB)'):(lang==='ar'?'البنك الإسلامي للتنمية':lang==='en'?'Islamic Development Bank':'Banque Islamique de Développement')));
    const issuerLogo=bankLogoDescriptor(issuerBank);
    const issuerCountry=String(independentSource?transfer.sender_bank_country||transfer.bank_origin_country||transfer.source_independent_country:transfer.sender_bank_country||transfer.bank_origin_country||transfer.source_bank_country||'—');
    const issuerAddress=String(independentSource?transfer.sender_bank_address||transfer.bank_origin_address||transfer.source_independent_bank_address:transfer.sender_bank_address||transfer.bank_origin_address||'—');
    const rawIssuerBic=String(transfer.sender_bank_bic||'').trim().toUpperCase();
    const issuerBic=/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(rawIssuerBic)?rawIssuerBic:'—';
    const senderDisplayName=String(independentSource?transfer.sender_display_name||transfer.source_independent_holder:transfer.sender_display_name||transfer.source_user_name||transfer.source_user_email||'—');
    const verifyLabel=lang==='en'?'Transfer certificate verification':lang==='ar'?'التحقق من شهادة التحويل':'Vérification de l’attestation de virement';
    const generalLabel=lang==='en'?'General information':lang==='ar'?'المعلومات العامة':'Informations générales';

    const createdAt=
      transfer.created_at
        ? new Date(transfer.created_at).toLocaleString(lang==='en'?'en-GB':lang==='ar'?'ar':'fr-FR')
        : '—';

    const amount=
      (Number(transfer.amount_cents||0)/100)
        .toLocaleString(lang==='en'?'en-US':lang==='ar'?'ar':'fr-FR',{
          minimumFractionDigits:2,
          maximumFractionDigits:2
        })+
      ' '+
      (transfer.currency||'USD');

    const sourceName=
      independentSource
        ? transfer.source_independent_holder||'—'
        : transfer.source_user_name ||
          transfer.source_user_email ||
          '—';

    const sourceIban=
      independentSource?'—':transfer.source_user_iban||'—';

    const notification=transfer.notification_method==='sms'?'SMS':lang==='ar'?'البريد الإلكتروني':lang==='en'?'Email':'E-mail';

    const esc=value=>String(value??'—')
      .replace(/&/g,'&amp;')
      .replace(/</g,'&lt;')
      .replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;')
      .replace(/'/g,'&#039;');

    res.send(`
      <!doctype html>
      <html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">

        <title>${esc(orderNumberDisplay)} — ${lang==='en'?'Verification':lang==='ar'?'التحقق':'Vérification'}</title>

        <style>
          *{
            box-sizing:border-box;
          }

          body{
            margin:0;
            font-family:Arial,sans-serif;
            background:#f3f7f5;
            color:#222;
          }

          .card{
            max-width:850px;
            margin:35px auto;
            background:#fff;
            padding:32px;
            border-radius:18px;
            box-shadow:0 8px 30px rgba(0,0,0,.08);
          }

          .header{
            text-align:center;
            border-bottom:1px solid #dce8e4;
            padding-bottom:22px;
            margin-bottom:25px;
          }

          .header img{
            width:110px;
            max-height:75px;
            object-fit:contain;
            margin-bottom:10px;
          }

          .header .logo-fallback{
            width:110px;
            height:75px;
            margin:0 auto 10px;
            display:flex;
            align-items:center;
            justify-content:center;
            border:1px solid #cbd8d3;
            border-radius:8px;
            background:#f4f7f6;
            color:#52655e;
            font-size:24px;
            font-weight:700;
          }

          h1{
            color:#073d34;
            margin:5px 0;
            font-size:27px;
          }

          h2{
            color:#073d34;
            font-size:18px;
            margin:25px 0 10px;
            padding-bottom:7px;
            border-bottom:2px solid #087f68;
          }

          .simulation{
            color:#087f68;
            font-weight:700;
            font-size:14px;
            margin-top:8px;
          }

          .order{
            text-align:center;
            font-weight:700;
            margin:15px 0;
          }

          .grid{
            display:grid;
            grid-template-columns:1fr 1fr;
            gap:12px 25px;
          }

          .field{
            padding:8px 0;
          }

          .label{
            font-size:12px;
            color:#687873;
            margin-bottom:3px;
          }

          .value{
            font-size:15px;
            font-weight:600;
            word-break:break-word;
          }

          .notice{
            margin-top:28px;
            padding:15px;
            border-radius:10px;
            background:#eef7f3;
            color:#073d34;
            text-align:center;
            font-weight:700;
          }

          @media(max-width:650px){
            .card{
              margin:15px;
              padding:22px;
            }

            .grid{
              grid-template-columns:1fr;
            }
          }
        </style>
      </head>

      <body>

        <div class="card">

          <div class="header">
            ${issuerLogo.logoUrl
              ? `<img src="${esc(issuerLogo.logoUrl)}" alt="${esc(issuerBank)}">`
              : `<div class="logo-fallback">${esc(issuerLogo.monogram)}</div>`
            }

            <h1>${esc(issuerBank)}</h1>

            <div>${lang==='en'?'TRANSFER CERTIFICATE':lang==='ar'?'شهادة تحويل':'ATTESTATION DE VIREMENT'}</div>

            <div class="simulation">
              ${lang==='en'?'Transfer certificate verification':lang==='ar'?'التحقق من شهادة التحويل':'Vérification de l’attestation de virement'}
            </div>
          </div>

          <div class="order">
            ${lang==='en'?'Transfer reference:':lang==='ar'?'مرجع التحويل:':'Référence du virement :'}
            ${esc(orderNumberDisplay)}
          </div>

          <h2>${generalLabel}</h2>

          <div class="grid">

            <div class="field">
              <div class="label">${lang==='en'?'Date':lang==='ar'?'التاريخ':'Date'}</div>
              <div class="value">${esc(createdAt)}</div>
            </div>

            <div class="field">
              <div class="label">${lang==='en'?'Status':lang==='ar'?'الحالة':'Statut'}</div>
              <div class="value">${esc(localizeTransferStatus(transfer.status,lang))}</div>
            </div>

          </div>

          <h2>${lang==='en'?'Issuing bank':lang==='ar'?'البنك المُصدِر':'Banque émettrice'}</h2>

          <div class="grid">

            ${independentSource?`<div class="field">
              <div class="label">${lang==='en'?'Internal reference':lang==='ar'?'المرجع الداخلي':'Référence interne'}</div>
              <div class="value">${esc(transfer.source_independent_reference)}</div>
            </div>`:''}

            <div class="field">
              <div class="label">${lang==='en'?'Bank':lang==='ar'?'البنك':'Banque'}</div>
              <div class="value">
                ${esc(issuerBank)}
              </div>
            </div>

            <div class="field">
              <div class="label">${lang==='en'?'Country / location':lang==='ar'?'البلد / الموقع':'Pays / implantation'}</div>
              <div class="value">
                ${esc(issuerCountry)}
              </div>
            </div>

            <div class="field">
              <div class="label">${lang==='en'?'Address':lang==='ar'?'العنوان':'Adresse'}</div>
              <div class="value">
                ${esc(issuerAddress)}
              </div>
            </div>

            <div class="field">
              <div class="label">BIC / SWIFT</div>
              <div class="value">${esc(issuerBic)}</div>
            </div>


          </div>

          <h2>${lang==='en'?'Ordering customer':lang==='ar'?'صاحب التحويل':"Donneur d'ordre"}</h2>

          <div class="grid">

            <div class="field">
              <div class="label">${lang==='en'?'Name':lang==='ar'?'الاسم':'Nom'}</div>
              <div class="value">${esc(sourceName)}</div>
            </div>

            <div class="field">
              <div class="label">${lang==='en'?'Display name':lang==='ar'?'الاسم المعروض':'Nom affiché'}</div>
              <div class="value">${esc(senderDisplayName)}</div>
            </div>

            ${independentSource?'':`<div class="field">
              <div class="label">${lang==='en'?'Account / IBAN':lang==='ar'?'الحساب / IBAN':'Compte / IBAN'}</div>
              <div class="value">${esc(sourceIban)}</div>
            </div>`}

          </div>

          <h2>${lang==='en'?'Beneficiary':lang==='ar'?'المستفيد':'Bénéficiaire'}</h2>

          <div class="grid">

            <div class="field">
              <div class="label">${lang==='en'?'Name':lang==='ar'?'الاسم':'Nom'}</div>
              <div class="value">
                ${esc(transfer.beneficiary_name)}
              </div>
            </div>

            <div class="field">
              <div class="label">${lang==='en'?'Country':lang==='ar'?'البلد':'Pays'}</div>
              <div class="value">
                ${esc(transfer.beneficiary_country)}
              </div>
            </div>

          </div>

          <h2>${lang==='en'?'Beneficiary bank':lang==='ar'?'بنك المستفيد':'Banque bénéficiaire'}</h2>

          <div class="grid">

            <div class="field">
              <div class="label">${lang==='en'?'Bank':lang==='ar'?'البنك':'Banque'}</div>
              <div class="value">
                ${esc(transfer.bank_name)}
              </div>
            </div>

            <div class="field">
              <div class="label">${lang==='en'?'Account / IBAN':lang==='ar'?'الحساب / IBAN':'Compte / IBAN'}</div>
              <div class="value">
                ${esc(transfer.iban || transfer.account_no)}
              </div>
            </div>

            <div class="field">
              <div class="label">BIC / SWIFT</div>
              <div class="value">
                ${esc(transfer.bic)}
              </div>
            </div>

          </div>

          <h2>${lang==='en'?'Transfer details':lang==='ar'?'تفاصيل التحويل':'Détails du virement'}</h2>

          <div class="grid">

            <div class="field">
              <div class="label">${lang==='en'?'Amount':lang==='ar'?'المبلغ':'Montant'}</div>
              <div class="value">${esc(amount)}</div>
            </div>



            <div class="field">
              <div class="label">${lang==='en'?'Notification method':lang==='ar'?'طريقة الإشعار':'Mode de notification'}</div>
              <div class="value">${esc(notification)}</div>
            </div>

            <div class="field">
              <div class="label">${lang==='en'?'Reason':lang==='ar'?'السبب':'Motif'}</div>
              <div class="value">
                ${esc(localizeTransferReason(transfer.reason,lang))}
              </div>
            </div>

            <div class="field">
              <div class="label">${lang==='en'?'Transfer conditions':lang==='ar'?'شروط التحويل':'Conditions du virement'}</div>
              <div class="value">
                ${esc(localizeTransferCondition(transfer.condition_text,lang))}
              </div>
            </div>

          </div>

          <div class="notice">
            ${lang==='en'?'Transfer certificate verification':lang==='ar'?'التحقق من شهادة التحويل':'Vérification de l’attestation de virement'}
          </div>

        </div>

      </body>
      </html>
    `);

  }catch(error){

    console.error(
      'Erreur vérification ordre:',
      error
    );

    res.status(500).send(
      'Erreur lors de la vérification de l’ordre.'
    );

  }
};

app.get('/verification/:orderNumber',renderExternalTransferVerification);

app.get('/attestation-verification',(req,res)=>{
  const token=String(req.query.token||'').trim();

  if(/^[a-f0-9]{48}$/i.test(token)){
    const trackingRow=db.prepare(
      "SELECT transfer_id FROM transfer_tracking WHERE token=? AND transfer_type='external'"
    ).get(token);

    if(!trackingRow){
      return res.status(404).send('Lien de vérification introuvable.');
    }

    return renderExternalTransferVerification({
      params:{orderNumber:'OV-'+String(trackingRow.transfer_id).padStart(8,'0')}
    },res);
  }

  const ref=String(req.query.ref||'').trim().toUpperCase();
  if(!/^OV-[0-9]{8}$/.test(ref)) return res.status(400).send('Référence invalide.');
  return res.redirect(302,'/verification/'+encodeURIComponent(ref));
});

app.get('/api/transfer-tracking/:token',(req,res)=>{
  try{
    let row=db.prepare(
      'SELECT * FROM transfer_tracking WHERE token=?'
    ).get(String(req.params.token||''));

    if(!row){
      return res.status(404).json({error:'TRACKING_NOT_FOUND'});
    }

    if(!row.opened_at){
      db.prepare(
        'UPDATE transfer_tracking SET opened_at=?,updated_at=? WHERE id=?'
      ).run(now(),now(),row.id);
      row=db.prepare('SELECT * FROM transfer_tracking WHERE id=?').get(row.id);
    }

    let transfer=null;
    let sender=null;
    let beneficiary=null;
    let details={};

    if(row.transfer_type==='external'){
      transfer=db.prepare(
        'SELECT * FROM external_transfers WHERE id=?'
      ).get(row.transfer_id);

      if(transfer){
        if(transfer.source_user_id){
          sender=db.prepare(
            'SELECT * FROM users WHERE id=?'
          ).get(transfer.source_user_id);
        }

        details={
          senderName:transfer.source_independent_account_id
            ? transfer.sender_display_name||transfer.source_independent_holder||''
            : transfer.sender_display_name||sender?.name||transfer.sender_bank_name||'',
          sourceHolder:transfer.source_independent_holder||'',
          sourceType:transfer.source_independent_account_id?'independent':'client',
          sourceReference:transfer.source_independent_reference||'',
          sourceBank:externalTransferIssuerBankName(transfer),
          sourceBankLogo:(()=>{const logo=bankLogoDescriptor(externalTransferIssuerBankName(transfer));return {name:logo.name,logoUrl:logo.logoUrl,monogram:logo.monogram,fallback:logo.fallback};})(),
          sourceCountry:transfer.sender_bank_country||transfer.bank_origin_country||transfer.source_independent_country||'',
          sourceAddress:transfer.sender_bank_address||transfer.bank_origin_address||transfer.source_independent_bank_address||'',
          sourceLocalBic:publishedBankAccountFormat(transfer.sender_bank_country,transfer.sender_bank_name)?.localBic||'',
          beneficiaryName:transfer.beneficiary_name||'',
          beneficiaryBank:transfer.bank_name||'',
          beneficiaryCountry:transfer.beneficiary_country||'',
          amountCents:Number(transfer.amount_cents)||0,
          currency:transfer.currency||'',
          reason:transfer.reason||'',
          conditionText:transfer.condition_text||'',
          createdAt:transfer.created_at||''
        };
      }
    }else if(row.transfer_type==='internal'){
      transfer=db.prepare(
        'SELECT * FROM internal_transfers WHERE id=?'
      ).get(row.transfer_id);

      if(transfer){
        sender=db.prepare(
          'SELECT * FROM users WHERE id=?'
        ).get(transfer.sender_user_id);

        beneficiary=db.prepare(
          'SELECT * FROM users WHERE id=?'
        ).get(transfer.beneficiary_user_id);

        details={
          senderName:sender?.name||'',
          beneficiaryName:beneficiary?.name||transfer.beneficiary_name||'',
          beneficiaryBank:'Banque Islamique de Développement',
          beneficiaryCountry:beneficiary?.bank_country||beneficiary?.country||'',
          amountCents:Number(transfer.amount_cents)||0,
          currency:transfer.currency||'',
          reason:transfer.reason||'',
          conditionText:transfer.condition_text||'',
          createdAt:transfer.created_at||''
        };
      }
    }else if(row.transfer_type==='incoming'){
      transfer=db.prepare(
        'SELECT * FROM incoming_transfers WHERE id=?'
      ).get(row.transfer_id);

      if(transfer){
        beneficiary=db.prepare(
          'SELECT * FROM users WHERE id=?'
        ).get(transfer.user_id);

        details={
          senderName:transfer.sender_name||'',
          beneficiaryName:beneficiary?.name||'',
          beneficiaryBank:'Banque Islamique de Développement',
          beneficiaryCountry:beneficiary?.bank_country||beneficiary?.country||'',
          amountCents:Number(transfer.amount_cents)||0,
          currency:beneficiary?.account_currency||'',
          reason:'',
          conditionText:transfer.condition_text||'',
          createdAt:transfer.created_at||''
        };
      }
    }

    if(!transfer){
      return res.status(404).json({error:'TRANSFER_NOT_FOUND'});
    }

    res.set('Cache-Control','no-store');
    return res.json({
      ok:true,
      reference:row.reference||String(row.transfer_id),
      status:row.status,
      language:['fr','en','ar'].includes(row.language)?row.language:'fr',
      progress:trackingProgress(row),
      paused:!!row.paused_at,
      released85:Number(row.released_85)===1,
      details
    });
  }catch(error){
    console.error('Erreur chargement détails suivi:',error);
    return res.status(500).json({error:'TRACKING_LOAD_FAILED'});
  }
});
app.get('/api/admin/transfer-tracking',adminAuth,(req,res)=>res.json(db.prepare('SELECT * FROM transfer_tracking ORDER BY id DESC').all().map(row=>({...row,progress:trackingProgress(row),paused:!!row.paused_at,released85:Number(row.released_85)===1}))));
app.patch('/api/admin/transfer-tracking/:id',adminAuth,(req,res)=>{const id=Number(req.params.id),action=String(req.body.action||'').toLowerCase();if(!Number.isInteger(id)||id<1)return res.status(400).json({error:'INVALID_TRACKING_ID'});const row=db.prepare('SELECT * FROM transfer_tracking WHERE id=?').get(id);if(!row)return res.status(404).json({error:'TRACKING_NOT_FOUND'});if(action==='pause'){if(!row.paused_at)db.prepare('UPDATE transfer_tracking SET paused_at=?,updated_at=? WHERE id=?').run(now(),now(),id);}else if(action==='resume'){if(row.paused_at)db.prepare('UPDATE transfer_tracking SET paused_total_ms=paused_total_ms+?,paused_at=NULL,updated_at=? WHERE id=?').run(Math.max(0,Date.now()-new Date(row.paused_at).getTime()),now(),id);}else if(action==='release85')db.prepare('UPDATE transfer_tracking SET released_85=1,released_at=?,paused_total_ms=0,paused_at=NULL,updated_at=? WHERE id=?').run(now(),now(),id);else if(action==='status'){const status=String(req.body.status||'').trim().slice(0,120);if(!status)return res.status(400).json({error:'STATUS_REQUIRED'});db.prepare('UPDATE transfer_tracking SET status=?,updated_at=? WHERE id=?').run(status,now(),id);notifyTrackingStatus(row,status);}else return res.status(400).json({error:'INVALID_ACTION'});const fresh=db.prepare('SELECT * FROM transfer_tracking WHERE id=?').get(id);res.json({ok:true,tracking:{...fresh,progress:trackingProgress(fresh),paused:!!fresh.paused_at,released85:Number(fresh.released_85)===1}});});
app.get('/suivi-virement/:token',(req,res)=>res.sendFile(path.join(__dirname,'tracking.html')));
app.get('/admin-suivi-virements',(req,res)=>res.sendFile(path.join(__dirname,'admin-tracking.html')));
app.get('/presentation',(req,res)=>{
  res.sendFile(path.join(__dirname,'presentation.html'));
});

app.get('/admin',(req,res)=>{
  res.sendFile(path.join(__dirname,'admin.html'));
});
app.get('/admin.html',(req,res)=>{
  res.sendFile(path.join(__dirname,'admin.html'));
});

app.get('/client',(req,res)=>{
  res.sendFile(path.join(__dirname,'index.html'));
});

app.get('/app',(req,res)=>{
  res.sendFile(path.join(__dirname,'index.html'));
});

app.get('/',(req,res)=>{
  res.sendFile(path.join(__dirname,'index.html'));
});


/* BID_INDEPENDENT_ACCOUNTS_V1 — comptes internes de simulation uniquement */
const independentMoneyToCents = value => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 999999999999) return null;
  return Math.round(n * 100);
};

// Identifiants sécurisés des comptes indépendants
ensureIndependentAccountColumn('login_username', "TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('login_password_salt', "TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('login_password_hash', "TEXT NOT NULL DEFAULT ''");
ensureIndependentAccountColumn('login_security_version', "INTEGER NOT NULL DEFAULT 1");

db.exec(`
CREATE TABLE IF NOT EXISTS independent_account_password_resets (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 account_id INTEGER,
 code_hash TEXT NOT NULL DEFAULT '',
 ip_hash TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_independent_password_resets_account
 ON independent_account_password_resets(account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_independent_password_resets_ip
 ON independent_account_password_resets(ip_hash, created_at);
`);

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_independent_accounts_login_username
  ON independent_accounts(lower(login_username))
  WHERE login_username <> ''
`);

function independentBankSlug(country, bankName) {
  return `${country}-${bankName}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function independentBankNameToken(bankName) {
  return String(bankName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'BANQUE';
}

function independentAccountReference(country, bankName, id) {
  const countryCode = BankCountryCodes[country] || 'XX';
  const bankToken = independentBankNameToken(bankName);
  return `${bankToken}-${countryCode}-${String(id).padStart(6, '0')}`;
}

function independentGeneratedUsername(country, bankName) {
  const countryCode = (BankCountryCodes[country] || 'XX').toLowerCase();
  const bankToken = independentBankNameToken(bankName)
    .toLowerCase().slice(0, 18).replace(/-+$/g, '') || 'banque';
  return `${countryCode}-${bankToken}-${crypto.randomBytes(5).toString('hex')}`;
}

function independentPasswordCredentials(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64);
  return {
    salt: salt.toString('hex'),
    hash: derived.toString('hex')
  };
}

function independentPasswordMatches(password, saltHex, hashHex) {
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    if (!salt.length || !expected.length) return false;
    const actual = crypto.scryptSync(password, salt, expected.length);
    return actual.length === expected.length &&
      crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const independentAccountSelect = `
 SELECT * FROM independent_accounts WHERE archived_at IS NULL
`;
app.get('/api/admin/independent-accounts', adminAuth, (req,res)=>{
  try {
    const q=String(req.query.q||'').trim();
    const rows=db.prepare(independentAccountSelect + `
      AND (?='' OR holder LIKE ? OR bank_name LIKE ? OR country LIKE ? OR reference LIKE ?)
      ORDER BY id DESC
    `).all(q,`%${q}%`,`%${q}%`,`%${q}%`,`%${q}%`);
    res.json({ok:true,accounts:rows.map(independentAccountWithCoordinates)});
  } catch(e) { console.error(e); res.status(500).json({error:'ACCOUNT_LIST_FAILED'}); }
});
app.post('/api/admin/independent-accounts', adminAuth, (req,res)=>{
  try {
    const holder=String(req.body.holder||'').trim().slice(0,160);
    const holderEmail=String(req.body.holder_email||'').trim().slice(0,200);
    const holderPhone=String(req.body.holder_phone||'').trim().slice(0,40);
    const holderAddress=String(req.body.holder_address||'').trim().slice(0,240);
    const holderPhoto=String(req.body.holder_photo||'');
    if(holderPhoto && (
      !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(holderPhoto) ||
      Buffer.byteLength(holderPhoto,'utf8')>75000
    )) return res.status(400).json({error:'INVALID_HOLDER_PHOTO'});
    const country=String(req.body.country||'').trim().slice(0,100);
    const bank=String(req.body.bank_name||'').trim().slice(0,160);
    const address=String(req.body.bank_address||'').trim().slice(0,240);
    const currency=BankCountryCurrencies[country]||'';
    const opened=String(req.body.opened_at||now().slice(0,10)).slice(0,10);
    const opening=independentMoneyToCents(req.body.opening_balance||0);
    const submittedBankDetails=req.body.bank_details&&typeof req.body.bank_details==='object'
      ?req.body.bank_details:{
        bic:req.body.bank_account_bic,
        transit_number:req.body.bank_transit_number,
        institution_number:req.body.bank_institution_number,
        account_number:req.body.bank_account_number,
        iban:req.body.bank_account_iban,
        rib:req.body.bank_account_rib,
        bank_code:req.body.bank_bank_code,
        branch_code:req.body.bank_branch_code,
        rib_key:req.body.bank_rib_key
      };
    const bankDetailsCheck=validateIndependentBankCoordinates(country,bank,submittedBankDetails);
    if(!bankDetailsCheck.ok)return res.status(400).json({error:bankDetailsCheck.error,field:bankDetailsCheck.field});
    const bankDetails=bankDetailsCheck.values;
    if(!holder||!country||!bank||!/^[A-Z]{3}$/.test(currency)||opening===null||!/^\d{4}-\d{2}-\d{2}$/.test(opened))
      return res.status(400).json({error:'INVALID_ACCOUNT_DATA'});
    let loginUsername = '';
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = independentGeneratedUsername(country, bank);
      if (!db.prepare('SELECT id FROM independent_accounts WHERE lower(login_username)=lower(?) LIMIT 1').get(candidate)) {
        loginUsername = candidate;
        break;
      }
    }
    if (!loginUsername) throw new Error('LOGIN_USERNAME_GENERATION_FAILED');

    const loginPassword = crypto.randomBytes(18).toString('base64url');
    const credentials = independentPasswordCredentials(loginPassword);
    const create=db.transaction(()=>{
      const result=db.prepare(`INSERT INTO independent_accounts
       (holder,holder_email,holder_phone,holder_address,holder_photo,country,bank_name,bank_address,
        currency,balance_cents,status,opened_at,bank_transit_number,bank_institution_number,
        bank_account_number,bank_account_bic,bank_account_iban,bank_account_rib,bank_bank_code,
        bank_branch_code,bank_rib_key,login_username,login_password_salt,login_password_hash,
        created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?, 'active',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
       .run(holder,holderEmail,holderPhone,holderAddress,holderPhoto,country,bank,address,currency,opening,opened,
         bankDetails.transit_number||'',bankDetails.institution_number||'',bankDetails.account_number||'',
         bankDetails.bic||'',bankDetails.iban||'',bankDetails.rib||'',bankDetails.bank_code||'',
         bankDetails.branch_code||'',bankDetails.rib_key||'',loginUsername,
         credentials.salt,credentials.hash,now(),now());
      const id=Number(result.lastInsertRowid);
      const ref = independentAccountReference(country, bank, id);
      db.prepare(`UPDATE independent_accounts
        SET reference=? WHERE id=?`)
        .run(ref,id);
      db.prepare(`INSERT INTO independent_account_movements
       (account_id,kind,amount_cents,description,balance_after_cents,created_at,created_by)
       VALUES (?,'opening',?,?,?,?,?)`)
       .run(id,opening,'Solde initial',opening,now(),req.session.adminId||null);
      return independentAccountWithCoordinates(db.prepare('SELECT * FROM independent_accounts WHERE id=?').get(id));
    });
    const account = create();
    res.status(201).json({
      ok: true,
      account,
      credentials: {
        login_username: loginUsername,
        initial_password: loginPassword
      }
    });
  } catch(e) {
    if(String(e.code||'').includes('SQLITE_CONSTRAINT_UNIQUE'))
      return res.status(409).json({error:'LOGIN_USERNAME_ALREADY_EXISTS'});
    console.error(e);
    res.status(500).json({error:'ACCOUNT_CREATE_FAILED'});
  }
});
app.get('/api/admin/independent-accounts/:id', adminAuth, (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:'INVALID_ID'});
  const account=db.prepare(independentAccountSelect+' AND id=?').get(id);
  if(!account) return res.status(404).json({error:'ACCOUNT_NOT_FOUND'});
  const movements=db.prepare(`SELECT * FROM independent_account_movements
    WHERE account_id=? ORDER BY created_at DESC,id DESC`).all(id);
  res.json({ok:true,account:independentAccountWithCoordinates(account),movements});
});
app.patch('/api/admin/independent-accounts/:id', adminAuth, (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:'INVALID_ID'});
  try{
    const updateAccount=db.transaction(()=>{
      const row=db.prepare(independentAccountSelect+' AND id=?').get(id);
      if(!row){
        const error=new Error('ACCOUNT_NOT_FOUND');
        error.code='ACCOUNT_NOT_FOUND';
        throw error;
      }
      const holder=String(req.body.holder??row.holder).trim().slice(0,160);
      const holderEmail=String(req.body.holder_email??row.holder_email??'').trim().slice(0,200);
      const holderPhone=String(req.body.holder_phone??row.holder_phone??'').trim().slice(0,40);
      const holderAddress=String(req.body.holder_address??row.holder_address??'').trim().slice(0,240);
      const country=String(req.body.country??row.country).trim().slice(0,100);
      const bank=String(req.body.bank_name??row.bank_name).trim().slice(0,160);
      const address=String(req.body.bank_address??row.bank_address).trim().slice(0,240);
      const currency=String(req.body.currency??row.currency).trim().toUpperCase();
      const opened=String(req.body.opened_at??row.opened_at).slice(0,10);
      const submittedBankDetails=req.body.bank_details&&typeof req.body.bank_details==='object'
        ?req.body.bank_details:{
          bic:req.body.bank_account_bic??row.bank_account_bic,
          transit_number:req.body.bank_transit_number??row.bank_transit_number,
          institution_number:req.body.bank_institution_number??row.bank_institution_number,
          account_number:req.body.bank_account_number??row.bank_account_number,
          iban:req.body.bank_account_iban??row.bank_account_iban,
          rib:req.body.bank_account_rib??row.bank_account_rib,
          bank_code:req.body.bank_bank_code??row.bank_bank_code,
          branch_code:req.body.bank_branch_code??row.bank_branch_code,
          rib_key:req.body.bank_rib_key??row.bank_rib_key
        };
      const bankDetailsCheck=validateIndependentBankCoordinates(country,bank,submittedBankDetails);
      if(!bankDetailsCheck.ok){
        const error=new Error(bankDetailsCheck.error);
        error.code=bankDetailsCheck.error;
        error.field=bankDetailsCheck.field;
        throw error;
      }
      const bankDetails=bankDetailsCheck.values;
      if(!holder||!country||!bank||!/^[A-Z]{3}$/.test(currency)||!/^\d{4}-\d{2}-\d{2}$/.test(opened)){
        const error=new Error('INVALID_ACCOUNT_DATA');
        error.code='INVALID_ACCOUNT_DATA';
        throw error;
      }
      if(currency!==String(row.currency).toUpperCase()){
        const processingTransfer=db.prepare(`
          SELECT id FROM external_transfers
          WHERE source_independent_account_id=? AND status='processing'
          LIMIT 1
        `).get(id);
        if(processingTransfer){
          const error=new Error('ACCOUNT_CURRENCY_LOCKED_BY_TRANSFER');
          error.code='ACCOUNT_CURRENCY_LOCKED_BY_TRANSFER';
          throw error;
        }
      }
      db.prepare(`UPDATE independent_accounts SET holder=?,holder_email=?,holder_phone=?,holder_address=?,
        country=?,bank_name=?,bank_address=?,currency=?,swift=?,iban=?,rib=?,opened_at=?,
        bank_transit_number=?,bank_institution_number=?,bank_account_number=?,bank_account_bic=?,
        bank_account_iban=?,bank_account_rib=?,bank_bank_code=?,bank_branch_code=?,bank_rib_key=?,updated_at=? WHERE id=?`)
        .run(holder,holderEmail,holderPhone,holderAddress,country,bank,address,currency,
          row.swift||'',row.iban||'',row.rib||'',opened,
          bankDetails.transit_number||'',bankDetails.institution_number||'',
          bankDetails.account_number||'',bankDetails.bic||'',
          bankDetails.iban||'',bankDetails.rib||'',
          bankDetails.bank_code||'',bankDetails.branch_code||'',
          bankDetails.rib_key||'',now(),id);
      return independentAccountWithCoordinates(db.prepare('SELECT * FROM independent_accounts WHERE id=?').get(id));
    });
    return res.json({ok:true,account:updateAccount.immediate()});
  }catch(error){
    if(error.code==='ACCOUNT_NOT_FOUND') return res.status(404).json({error:error.code});
    if(error.code==='INVALID_ACCOUNT_DATA') return res.status(400).json({error:error.code});
    if(['BANK_COORDINATE_RULE_NOT_FOUND','BANK_FIELD_REQUIRED','BANK_FIELD_FORMAT_INVALID','BANK_FIELD_BANK_MISMATCH','INVALID_IBAN_FORMAT','INVALID_IBAN_CHECKSUM','INVALID_BIC_FORMAT'].includes(error.code)) return res.status(400).json({error:error.code,field:error.field});
    if(error.code==='ACCOUNT_CURRENCY_LOCKED_BY_TRANSFER') return res.status(409).json({error:error.code});
    console.error('INDEPENDENT_ACCOUNT_UPDATE_FAILED',error);
    return res.status(500).json({error:'INDEPENDENT_ACCOUNT_UPDATE_FAILED'});
  }
});
app.post('/api/admin/independent-accounts/:id/movements', adminAuth, (req,res)=>{
  const id=Number(req.params.id), kind=String(req.body.kind||'');
  const cents=independentMoneyToCents(req.body.amount);
  const description=String(req.body.description||'').trim().slice(0,240);
  if(!Number.isInteger(id)||id<1||!['credit','debit'].includes(kind)||cents===null||cents<=0||!description)
    return res.status(400).json({error:'INVALID_MOVEMENT'});
  try {
    const move=db.transaction(()=>{
      const account=db.prepare(independentAccountSelect+' AND id=?').get(id);
      if(!account) throw new Error('ACCOUNT_NOT_FOUND');
      if(account.status!=='active') throw new Error('ACCOUNT_BLOCKED');
      const next=account.balance_cents+(kind==='credit'?cents:-cents);
      if(next<0) throw new Error('INSUFFICIENT_BALANCE');
      db.prepare('UPDATE independent_accounts SET balance_cents=?,updated_at=? WHERE id=?').run(next,now(),id);
      const result=db.prepare(`INSERT INTO independent_account_movements
       (account_id,kind,amount_cents,description,balance_after_cents,created_at,created_by)
       VALUES (?,?,?,?,?,?,?)`)
       .run(id,kind,cents,description,next,now(),req.session.adminId||null);
      return {movement:db.prepare('SELECT * FROM independent_account_movements WHERE id=?').get(result.lastInsertRowid),
        account:db.prepare('SELECT * FROM independent_accounts WHERE id=?').get(id)};
    });
    res.json({ok:true,...move()});
  } catch(e) {
    const status=['ACCOUNT_NOT_FOUND'].includes(e.message)?404:
      ['ACCOUNT_BLOCKED','INSUFFICIENT_BALANCE'].includes(e.message)?409:500;
    res.status(status).json({error:e.message||'MOVEMENT_FAILED'});
  }
});
app.patch('/api/admin/independent-accounts/:id/status', adminAuth, (req,res)=>{
  const id=Number(req.params.id), status=String(req.body.status||'');
  if(!['active','blocked'].includes(status)) return res.status(400).json({error:'INVALID_STATUS'});
  const result=db.prepare(`UPDATE independent_accounts SET status=?,updated_at=?
    WHERE id=? AND archived_at IS NULL`).run(status,now(),id);
  if(!result.changes) return res.status(404).json({error:'ACCOUNT_NOT_FOUND'});
  res.json({ok:true});
});
app.delete('/api/admin/independent-accounts/:id', adminAuth, (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1)return res.status(400).json({error:'INVALID_ID'});
  try{
    const removeAccount=db.transaction(()=>{
      const account=db.prepare('SELECT id FROM independent_accounts WHERE id=? AND archived_at IS NULL').get(id);
      if(!account)throw new Error('ACCOUNT_NOT_FOUND');
      const linkedTransfers=Number(db.prepare(`SELECT COUNT(*) AS total FROM external_transfers
        WHERE source_independent_account_id=?`).get(id).total)||0;
      if(linkedTransfers)throw new Error('ACCOUNT_HAS_LINKED_TRANSFERS');
      db.prepare('DELETE FROM independent_account_movements WHERE account_id=?').run(id);
      const result=db.prepare('DELETE FROM independent_accounts WHERE id=? AND archived_at IS NULL').run(id);
      if(result.changes!==1)throw new Error('ACCOUNT_NOT_FOUND');
    });
    removeAccount.immediate();
    return res.json({ok:true,deleted:true});
  }catch(error){
    if(error.message==='ACCOUNT_NOT_FOUND')return res.status(404).json({error:error.message});
    if(error.message==='ACCOUNT_HAS_LINKED_TRANSFERS')return res.status(409).json({error:error.message,message:'Ce compte possède encore des virements. Traitez ou supprimez chaque virement individuellement avant de supprimer définitivement le compte.'});
    console.error('INDEPENDENT_ACCOUNT_DELETE_FAILED',error);
    return res.status(500).json({error:'INDEPENDENT_ACCOUNT_DELETE_FAILED'});
  }
});
app.get('/api/admin/independent-accounts/:id/statement.pdf', adminAuth, (req,res)=>{
  const id=Number(req.params.id);
  const row=db.prepare(independentAccountSelect+' AND id=?').get(id);
  if(!row) return res.status(404).json({error:'ACCOUNT_NOT_FOUND'});
  const account=independentAccountWithCoordinates(row);
  const from=String(req.query.from||'0001-01-01').slice(0,10);
  const to=String(req.query.to||now().slice(0,10)).slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)
    return res.status(400).json({error:'INVALID_PERIOD'});
  const before=db.prepare(`SELECT balance_after_cents FROM independent_account_movements
    WHERE account_id=? AND substr(created_at,1,10)<? ORDER BY created_at DESC,id DESC LIMIT 1`).get(id,from);
  const movements=db.prepare(`SELECT * FROM independent_account_movements
    WHERE account_id=? AND substr(created_at,1,10)>=? AND substr(created_at,1,10)<=?
    ORDER BY created_at,id`).all(id,from,to);
  const opening=before?before.balance_after_cents:0;
  const closing=movements.length?movements[movements.length-1].balance_after_cents:opening;
  const fmt=n=>new Intl.NumberFormat('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n/100)+' '+account.currency;
  res.setHeader('Content-Type','application/pdf');
  res.setHeader('Content-Disposition',`attachment; filename="releve-interne-${account.reference}.pdf"`);
  const doc=new PDFDocument({margin:48,size:'A4'});
  doc.pipe(res);
  doc.fillColor('#123b35').fontSize(18).text('RELEVÉ INTERNE DE DÉMONSTRATION', {align:'center'});
  doc.moveDown(.3).fillColor('#a12626').fontSize(10).text('DOCUMENT DE DÉMONSTRATION — NON ÉMIS NI VALIDÉ PAR LA BANQUE — NON UTILISABLE POUR UN PAIEMENT', {align:'center'});
  doc.moveDown().fillColor('#222').fontSize(10);
  doc.text('Établissement référencé : '+account.bank_name);
  doc.text('Adresse de référence : '+(account.bank_address||'Non renseignée'));
  doc.text('Titulaire : '+account.holder);
  doc.text('Contact titulaire : '+[account.holder_phone].filter(Boolean).join(' | '));
  doc.text('Adresse de contact : '+(account.holder_address||'Non renseignée'));
  doc.text('Pays : '+account.country);
  doc.text('Référence interne : '+account.reference);
  doc.text('BIC / SWIFT déclaré (non vérifié) : '+account.swift);
  doc.text('IBAN déclaré (non vérifié) : '+account.iban);
  doc.text('RIB déclaré (non vérifié) : '+account.rib);
  doc.text('Période : '+from+' au '+to);
  doc.moveDown().text('Solde d’ouverture : '+fmt(opening));
  doc.moveDown(.5);
  doc.fontSize(9).text('Date | Type | Description | Montant | Solde après opération');
  doc.moveTo(48,doc.y+4).lineTo(547,doc.y+4).stroke();
  doc.moveDown(.6);
  for(const m of movements){
    const label=m.kind==='opening'?'Ouverture':m.kind==='credit'?'Crédit':'Débit';
    const amount=(m.kind==='debit'?'-':'+')+fmt(m.amount_cents);
    doc.fontSize(8).fillColor('#222').text(
      `${m.created_at.slice(0,10)} | ${label} | ${m.description} | ${amount} | ${fmt(m.balance_after_cents)}`,
      {width:499}
    );
    if(doc.y>720){doc.addPage();doc.fontSize(8);}
  }
  doc.moveDown().fontSize(11).fillColor('#123b35').text('Solde de clôture : '+fmt(closing));
  doc.moveDown().fontSize(8).fillColor('#a12626')
    .text('Ce document est un relevé interne de démonstration. Il ne constitue pas un relevé bancaire, ne prouve aucun dépôt auprès de la banque référencée et ne permet aucune opération de paiement.');
  doc.end();
});


// Pages bancaires personnalisées — espace BID
function findIndependentBankBySlug(slug) {
  return db.prepare(`
    SELECT DISTINCT country, bank_name
    FROM independent_accounts
    WHERE status='active' AND archived_at IS NULL
      AND login_username <> ''
  `).all().find(row =>
    independentBankSlug(row.country,row.bank_name) === String(slug)
  ) || null;
}

function independentAccountAuth(req,res,next) {
  const id=Number(req.session.independentAccountId);
  if(!Number.isInteger(id)||id<1)
    return res.status(401).json({error:'LOGIN_REQUIRED'});
  const account=db.prepare(`
    SELECT id,status,archived_at,country,bank_name,login_security_version
    FROM independent_accounts WHERE id=?
  `).get(id);
  if(!account||account.status!=='active'||account.archived_at)
    return res.status(403).json({error:'ACCOUNT_UNAVAILABLE'});
  if(Number(req.session.independentAccountSecurityVersion||0)!==Number(account.login_security_version||1)){
    delete req.session.independentAccountId;
    delete req.session.independentBankSlug;
    delete req.session.independentAccountSecurityVersion;
    return req.session.save(()=>res.status(401).json({error:'LOGIN_REQUIRED'}));
  }
  req.independentAccountId=id;
  req.independentAccount=account;
  next();
}

app.get('/banques/:slug',(req,res)=>{
  const bank=findIndependentBankBySlug(req.params.slug);
  if(!bank)return res.status(404).send('Page bancaire introuvable.');
  res.sendFile(path.join(__dirname,'independent-bank.html'));
});

app.get('/api/independent-bank/:slug',(req,res)=>{
  const bank=findIndependentBankBySlug(req.params.slug);
  if(!bank)return res.status(404).json({error:'BANK_PAGE_NOT_FOUND'});
  res.json({
    ok:true,
    bank_name:bank.bank_name,
    country:bank.country,
    notice:'Portail indépendant de démonstration. Ce service n’est ni officiel, ni affilié à la banque référencée, et ne permet aucune opération bancaire réelle.'
  });
});

app.post('/api/independent-bank/:slug/login',(req,res)=>{
  try {
    const bank=findIndependentBankBySlug(req.params.slug);
    if(!bank)return res.status(404).json({error:'BANK_PAGE_NOT_FOUND'});
    const username=String(req.body.username||'').trim().toLowerCase();
    const password=String(req.body.password||'');
    if(!username||!password||password.length>200)
      return res.status(401).json({error:'INVALID_LOGIN'});
    const account=db.prepare(`
      SELECT id,login_password_salt,login_password_hash,login_security_version
      FROM independent_accounts
      WHERE lower(login_username)=?
        AND lower(country)=lower(?)
        AND lower(bank_name)=lower(?)
        AND status='active' AND archived_at IS NULL
      LIMIT 1
    `).get(username,bank.country,bank.bank_name);
    if(!account||!independentPasswordMatches(
      password,account.login_password_salt,account.login_password_hash
    ))return res.status(401).json({error:'INVALID_LOGIN'});
    regenerateSession(req, err => {
      if(err){
        console.error('HOLDER_SESSION_REGENERATE_FAILED', err);
        return res.status(500).json({error:'SESSION_CREATE_FAILED'});
      }

      req.session.independentAccountId=account.id;
      req.session.independentBankSlug=req.params.slug;
      req.session.independentAccountSecurityVersion=Number(account.login_security_version||1);
      req.session.save(saveError=>{
        if(saveError){
          console.error('HOLDER_SESSION_SAVE_FAILED', saveError);
          return res.status(500).json({error:'SESSION_SAVE_FAILED'});
        }
        res.json({ok:true});
      });
    });
  } catch(error) {
    console.error(error);
    res.status(500).json({error:'LOGIN_FAILED'});
  }
});

const independentResetResponse = {
  ok:true,
  message:'If the account is eligible, a recovery code will be sent to its registered email address.'
};

function independentResetSecret() {
  const secret = String(process.env.SESSION_SECRET || '').trim();
  if (secret.length < 32) {
    throw new Error('SESSION_SECRET_REQUIRED_OR_TOO_SHORT');
  }
  return secret;
}

function independentResetHash(code, resetId) {
  return crypto.createHmac('sha256', independentResetSecret())
    .update(String(resetId)+':'+String(code)).digest('hex');
}

app.post('/api/independent-bank/:slug/password-reset/request', async (req,res)=>{
  try {
    const username=String(req.body.username||'').trim().toLowerCase().slice(0,40);
    const bank=findIndependentBankBySlug(req.params.slug);
    const account=(bank && username) ? db.prepare(`
      SELECT id,holder,holder_email
      FROM independent_accounts
      WHERE lower(login_username)=?
        AND lower(country)=lower(?) AND lower(bank_name)=lower(?)
        AND status='active' AND archived_at IS NULL
      LIMIT 1
    `).get(username,bank.country,bank.bank_name) : null;

    const ipHash=crypto.createHmac('sha256',independentResetSecret())
      .update(String(req.ip||'unknown')).digest('hex');

    const nowMs=Date.now();
    const recentIp=db.prepare(`
      SELECT COUNT(*) AS total FROM independent_account_password_resets
      WHERE ip_hash=? AND created_at>=?
    `).get(ipHash,new Date(nowMs-15*60*1000).toISOString()).total;

    const recentAccount=account ? db.prepare(`
      SELECT COUNT(*) AS total FROM independent_account_password_resets
      WHERE account_id=? AND created_at>=?
    `).get(account.id,new Date(nowMs-15*60*1000).toISOString()).total : 0;

    const allowed=recentIp<10 && recentAccount<3;
    const code=account && allowed && account.holder_email
      ? String(crypto.randomInt(100000,1000000)) : '';

    const insert=db.prepare(`
      INSERT INTO independent_account_password_resets
      (account_id,code_hash,ip_hash,created_at,expires_at)
      VALUES (?,?,?,?,?)
    `).run(
      account ? account.id : null,
      '',
      ipHash,
      new Date(nowMs).toISOString(),
      new Date(nowMs+10*60*1000).toISOString()
    );

    if(code) {
      const resetId=Number(insert.lastInsertRowid);
      db.prepare('UPDATE independent_account_password_resets SET code_hash=? WHERE id=?')
        .run(independentResetHash(code,resetId),resetId);

      try {
        await sendApplicationEmail({
          to:account.holder_email,
          subject:'Your account recovery code',
          text:`Your recovery code is ${code}. It expires in 10 minutes. If you did not request this code, ignore this email.`,
          html:`<p>Your account recovery code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>This code expires in 10 minutes. If you did not request it, ignore this email.</p>`
        });
      } catch(mailError) {
        console.error('INDEPENDENT_PASSWORD_RESET_EMAIL_FAILED',mailError.code||mailError.message);
        db.prepare('UPDATE independent_account_password_resets SET used_at=? WHERE id=?')
          .run(new Date().toISOString(),resetId);
      }
    }

    db.prepare(`
      DELETE FROM independent_account_password_resets
      WHERE created_at<?
    `).run(new Date(nowMs-48*60*60*1000).toISOString());

    return res.json(independentResetResponse);
  } catch(error) {
    console.error('INDEPENDENT_PASSWORD_RESET_REQUEST_FAILED',error);
    return res.json(independentResetResponse);
  }
});

app.post('/api/independent-bank/:slug/password-reset/confirm',(req,res)=>{
  try {
    const username=String(req.body.username||'').trim().toLowerCase().slice(0,40);
    const code=String(req.body.code||'').trim();
    const newPassword=String(req.body.newPassword||'');
    const confirmPassword=String(req.body.confirmPassword||'');

    if(newPassword.length<8)return res.status(400).json({error:'PASSWORD_TOO_SHORT'});
    if(newPassword.length>200)return res.status(400).json({error:'PASSWORD_TOO_LONG'});
    if(newPassword!==confirmPassword)return res.status(400).json({error:'PASSWORD_CONFIRMATION_MISMATCH'});
    if(!/^\d{6}$/.test(code))return res.status(400).json({error:'RESET_CODE_INVALID'});

    const bank=findIndependentBankBySlug(req.params.slug);
    if(!bank)return res.status(400).json({error:'RESET_CODE_INVALID'});

    const account=db.prepare(`
      SELECT id FROM independent_accounts
      WHERE lower(login_username)=?
        AND lower(country)=lower(?) AND lower(bank_name)=lower(?)
        AND status='active' AND archived_at IS NULL
      LIMIT 1
    `).get(username,bank.country,bank.bank_name);

    if(!account)return res.status(400).json({error:'RESET_CODE_INVALID'});

    const reset=db.prepare(`
      SELECT * FROM independent_account_password_resets
      WHERE account_id=? AND used_at IS NULL AND expires_at>?
      ORDER BY id DESC LIMIT 1
    `).get(account.id,new Date().toISOString());

    if(!reset || reset.attempts>=5) {
      return res.status(400).json({error:'RESET_CODE_INVALID'});
    }

    const expected=Buffer.from(reset.code_hash,'hex');
    const actual=Buffer.from(independentResetHash(code,reset.id),'hex');
    const matches=expected.length===actual.length &&
      crypto.timingSafeEqual(expected,actual);

    if(!matches) {
      db.prepare('UPDATE independent_account_password_resets SET attempts=attempts+1 WHERE id=?')
        .run(reset.id);
      return res.status(400).json({error:'RESET_CODE_INVALID'});
    }

    const credentials=independentPasswordCredentials(newPassword);
    const update=db.transaction(()=>{
      const changed=db.prepare(`
        UPDATE independent_accounts
        SET login_password_salt=?,login_password_hash=?,
            login_security_version=login_security_version+1
        WHERE id=? AND status='active' AND archived_at IS NULL
      `).run(credentials.salt,credentials.hash,account.id);
      if(changed.changes!==1)throw new Error('PASSWORD_UPDATE_FAILED');
      db.prepare('UPDATE independent_account_password_resets SET used_at=? WHERE id=?')
        .run(new Date().toISOString(),reset.id);
      db.prepare(`
        UPDATE independent_account_password_resets
        SET used_at=?
        WHERE account_id=? AND id<>? AND used_at IS NULL
      `).run(new Date().toISOString(),account.id,reset.id);
    });
    update();
    res.json({ok:true});
  } catch(error) {
    console.error('INDEPENDENT_PASSWORD_RESET_CONFIRM_FAILED',error);
    res.status(500).json({error:'PASSWORD_UPDATE_FAILED'});
  }
});

app.get('/api/independent-account/me',independentAccountAuth,(req,res)=>{
  try {
    if(req.session.independentBankSlug !==
       independentBankSlug(req.independentAccount.country,req.independentAccount.bank_name))
      return res.status(403).json({error:'BANK_PAGE_MISMATCH'});

    const account=db.prepare(`
      SELECT * FROM independent_accounts
      WHERE id=? AND status='active' AND archived_at IS NULL
    `).get(req.independentAccountId);

    if(!account)return res.status(403).json({error:'ACCOUNT_UNAVAILABLE'});

    const safeAccount=independentAccountWithCoordinates(account);

    const movements=db.prepare(`
      SELECT kind,amount_cents,description,balance_after_cents,created_at
      FROM independent_account_movements
      WHERE account_id=? ORDER BY created_at DESC,id DESC LIMIT 200
    `).all(account.id);

    res.json({
      ok:true,
      account:{
        reference:safeAccount.reference,
        holder:safeAccount.holder,
        holder_photo:safeAccount.holder_photo||'',
        holder_email:safeAccount.holder_email,
        holder_phone:safeAccount.holder_phone,
        holder_address:safeAccount.holder_address,
        bank_name:safeAccount.bank_name,
        bank_address:safeAccount.bank_address,
        country:safeAccount.country,
        currency:safeAccount.currency,
        balance_cents:safeAccount.balance_cents,
        status:safeAccount.status,
        opened_at:safeAccount.opened_at,
        swift:safeAccount.swift,
        iban:safeAccount.iban,
        rib:safeAccount.rib,
        bank_transit_number:safeAccount.bank_transit_number,
        bank_institution_number:safeAccount.bank_institution_number,
        bank_account_number:safeAccount.bank_account_number,
        bank_account_bic:safeAccount.bank_account_bic,
        bank_account_iban:safeAccount.bank_account_iban,
        bank_account_rib:safeAccount.bank_account_rib,
        bank_bank_code:safeAccount.bank_bank_code,
        bank_branch_code:safeAccount.bank_branch_code,
        bank_rib_key:safeAccount.bank_rib_key
      },
      movements
    });
  } catch(error) {
    console.error(error);
    res.status(500).json({error:'ACCOUNT_LOAD_FAILED'});
  }
});

app.post('/api/independent-account/change-password',independentAccountAuth,(req,res)=>{
  try {
    if(req.session.independentBankSlug !==
       independentBankSlug(req.independentAccount.country,req.independentAccount.bank_name))
      return res.status(403).json({error:'BANK_PAGE_MISMATCH'});

    const currentPassword=String(req.body.currentPassword||'');
    const newPassword=String(req.body.newPassword||'');
    const confirmPassword=String(req.body.confirmPassword||'');

    if(!currentPassword||currentPassword.length>200)
      return res.status(400).json({error:'CURRENT_PASSWORD_REQUIRED'});

    if(newPassword.length<8)
      return res.status(400).json({error:'PASSWORD_TOO_SHORT'});

    if(newPassword.length>200)
      return res.status(400).json({error:'PASSWORD_TOO_LONG'});

    if(newPassword!==confirmPassword)
      return res.status(400).json({error:'PASSWORD_CONFIRMATION_MISMATCH'});

    if(newPassword===currentPassword)
      return res.status(400).json({error:'PASSWORD_UNCHANGED'});

    const account=db.prepare(`
      SELECT login_password_salt,login_password_hash
      FROM independent_accounts
      WHERE id=? AND status='active' AND archived_at IS NULL
    `).get(req.independentAccountId);

    if(!account||!independentPasswordMatches(
      currentPassword,account.login_password_salt,account.login_password_hash
    ))
      return res.status(400).json({error:'CURRENT_PASSWORD_INVALID'});

    const credentials=independentPasswordCredentials(newPassword);
    const result=db.prepare(`
      UPDATE independent_accounts
      SET login_password_salt=?,login_password_hash=?,
          login_security_version=login_security_version+1
      WHERE id=? AND status='active' AND archived_at IS NULL
    `).run(credentials.salt,credentials.hash,req.independentAccountId);

    if(result.changes!==1)
      return res.status(409).json({error:'PASSWORD_UPDATE_FAILED'});

    req.session.independentAccountSecurityVersion=
      Number(req.session.independentAccountSecurityVersion||1)+1;
    req.session.save(saveError=>{
      if(saveError)return res.status(500).json({error:'PASSWORD_UPDATE_FAILED'});
      res.json({ok:true});
    });
  } catch(error) {
    console.error('INDEPENDENT_ACCOUNT_PASSWORD_CHANGE_FAILED',error);
    res.status(500).json({error:'PASSWORD_UPDATE_FAILED'});
  }
});

app.post('/api/independent-account/logout',(req,res)=>{
  delete req.session.independentAccountId;
  delete req.session.independentBankSlug;
  req.session.save(err=>{
    if(err)return res.status(500).json({error:'LOGOUT_FAILED'});
    res.json({ok:true});
  });
});





/* BID_INDEPENDENT_TO_INDEPENDENT_TRANSFERS_V1 */
db.exec(`
CREATE TABLE IF NOT EXISTS independent_account_transfers (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 reference TEXT NOT NULL UNIQUE,
 source_account_id INTEGER NOT NULL,
 destination_account_id INTEGER NOT NULL,
 source_snapshot_json TEXT NOT NULL,
 destination_snapshot_json TEXT NOT NULL,
 amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
 currency TEXT NOT NULL,
 reason TEXT NOT NULL,
 condition_text TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'preparation'
  CHECK(status IN ('preparation','awaiting_conditions','conditions_satisfied','executed','refused')),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 executed_at TEXT,
 created_by INTEGER,
 executed_by INTEGER
);

CREATE INDEX IF NOT EXISTS idx_ia_transfers_source
 ON independent_account_transfers(source_account_id,created_at);
CREATE INDEX IF NOT EXISTS idx_ia_transfers_destination
 ON independent_account_transfers(destination_account_id,created_at);
CREATE INDEX IF NOT EXISTS idx_ia_transfers_status
 ON independent_account_transfers(status,created_at);

CREATE TABLE IF NOT EXISTS independent_account_transfer_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 transfer_id INTEGER NOT NULL,
 old_status TEXT NOT NULL DEFAULT '',
 new_status TEXT NOT NULL,
 note TEXT NOT NULL DEFAULT '',
 changed_by INTEGER,
 created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ia_transfer_history
 ON independent_account_transfer_history(transfer_id,created_at,id);
`);


/* BID_TRANSFER_CURRENCY_CONVERSION_COLUMNS_V1 */
function ensureIndependentTransferCurrencyColumns(table) {
 const allowed = [
  'independent_internal_transfers',
  'independent_account_transfers'
 ];
 if (!allowed.includes(table)) throw new Error('INVALID_TRANSFER_TABLE');

 const definitions = {
  source_amount_cents: 'INTEGER',
  source_currency: 'TEXT',
  beneficiary_amount_cents: 'INTEGER',
  beneficiary_currency: 'TEXT',
  exchange_rate: 'TEXT',
  exchange_rate_date: 'TEXT',
  exchange_rate_source: 'TEXT'
 };

 const columns = db.prepare('PRAGMA table_info(' + table + ')').all();
 for (const [name, definition] of Object.entries(definitions)) {
  if (!columns.some(column => column.name === name)) {
   db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + name + ' ' + definition);
  }
 }

 db.prepare(
  'UPDATE ' + table + ' SET ' +
  'source_amount_cents=COALESCE(source_amount_cents,amount_cents),' +
  'source_currency=COALESCE(source_currency,currency),' +
  'beneficiary_amount_cents=COALESCE(beneficiary_amount_cents,amount_cents),' +
  'beneficiary_currency=COALESCE(beneficiary_currency,currency),' +
  "exchange_rate=COALESCE(exchange_rate,'1')," +
  "exchange_rate_date=COALESCE(exchange_rate_date,substr(created_at,1,10))," +
  "exchange_rate_source=COALESCE(exchange_rate_source,'legacy')"
 ).run();
}

ensureIndependentTransferCurrencyColumns('independent_internal_transfers');
ensureIndependentTransferCurrencyColumns('independent_account_transfers');

/* BID_INDEPENDENT_INTERNAL_TRANSFER_ROUTES_V1 */

const independentInternalTransferStatuses = [
  'preparation',
  'awaiting_conditions',
  'conditions_satisfied',
  'executed',
  'refused'
];

const independentInternalTransferTransitions = {
  preparation: ['awaiting_conditions', 'refused'],
  awaiting_conditions: ['conditions_satisfied', 'refused'],
  conditions_satisfied: ['awaiting_conditions', 'refused'],
  executed: [],
  refused: []
};


/* BID_INDEPENDENT_TRANSFER_EXCHANGE_SERVICE_V1 */
async function independentTransferExchangeQuote(sourceCurrency, destinationCurrency, amountCents) {
  const base = String(sourceCurrency || '').trim().toUpperCase();
  const quote = String(destinationCurrency || '').trim().toUpperCase();

  if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote))
    throw new Error('ACCOUNT_CURRENCY_MISSING');

  if (!Number.isSafeInteger(amountCents) || amountCents <= 0)
    throw new Error('INVALID_AMOUNT');

  if (base === quote) {
    return {
      source_amount_cents: amountCents,
      beneficiary_amount_cents: amountCents,
      source_currency: base,
      beneficiary_currency: quote,
      exchange_rate: '1',
      exchange_rate_date: now().slice(0, 10),
      exchange_rate_source: 'same_currency'
    };
  }

  let response;
  try {
    response = await fetch(
      `https://api.frankfurter.dev/v2/rate/${encodeURIComponent(base)}/${encodeURIComponent(quote)}`,
      { signal: AbortSignal.timeout(10000) }
    );
  } catch (_) {
    throw new Error('EXCHANGE_RATE_UNAVAILABLE');
  }

  if (!response.ok) throw new Error('EXCHANGE_RATE_UNAVAILABLE');

  let data;
  try {
    data = await response.json();
  } catch (_) {
    throw new Error('EXCHANGE_RATE_INVALID');
  }

  const rate = Number(data.rate);
  const rateText = String(data.rate);

  const rateDate = String(data.date || '');
  const parsedRateDate = new Date(`${rateDate}T00:00:00.000Z`);
  const latestAllowedRateDate = new Date(Date.now() + 86400000)
    .toISOString().slice(0, 10);

  if (data.base !== base || data.quote !== quote ||
      !Number.isFinite(rate) || rate <= 0 ||
      !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(rateText) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(rateDate) ||
      !Number.isFinite(parsedRateDate.getTime()) ||
      parsedRateDate.toISOString().slice(0, 10) !== rateDate ||
      rateDate > latestAllowedRateDate) {
    throw new Error('EXCHANGE_RATE_INVALID');
  }

  const parts = rateText.toLowerCase().split('e');
  const decimalParts = parts[0].split('.');
  const fractionDigits = decimalParts[1] || '';
  let numerator = BigInt(decimalParts[0] + fractionDigits);
  let denominator = 10n ** BigInt(fractionDigits.length);
  const exponent = parts.length > 1 ? Number(parts[1]) : 0;

  if (exponent > 0) numerator *= 10n ** BigInt(exponent);
  if (exponent < 0) denominator *= 10n ** BigInt(-exponent);

  const scaled = BigInt(amountCents) * numerator;
  const rounded = (scaled + denominator / 2n) / denominator;

  if (rounded <= 0n || rounded > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('CONVERTED_AMOUNT_OUT_OF_RANGE');

  return {
    source_amount_cents: amountCents,
    beneficiary_amount_cents: Number(rounded),
    source_currency: base,
    beneficiary_currency: quote,
    exchange_rate: rateText,
    exchange_rate_date: data.date,
    exchange_rate_source: 'Frankfurter API v2'
  };
}

function independentTransferSnapshot(row) {
  try { return JSON.parse(row || '{}'); }
  catch (_) { return {}; }
}

app.get('/api/admin/independent-internal-transfers', adminAuth, (req,res)=>{
  try {
    const transfers = db.prepare(`
      SELECT * FROM independent_internal_transfers
      ORDER BY created_at DESC, id DESC
      LIMIT 300
    `).all();

    const history = db.prepare(`
      SELECT * FROM independent_internal_transfer_history
      WHERE transfer_id=?
      ORDER BY created_at ASC, id ASC
    `);

    res.json({
      ok:true,
      transfers:transfers.map(row=>({
        ...row,
        sender:independentTransferSnapshot(row.sender_snapshot_json),
        beneficiary:independentTransferSnapshot(row.beneficiary_snapshot_json),
        history:history.all(row.id)
      }))
    });
  } catch(error) {
    console.error('INDEPENDENT_INTERNAL_TRANSFER_LIST_FAILED',error);
    res.status(500).json({error:'TRANSFER_LIST_FAILED'});
  }
});

app.post('/api/admin/independent-internal-transfers', adminAuth, async (req,res)=>{
  const sourceId=Number(req.body.source_user_id);
  const destinationId=Number(req.body.destination_independent_account_id);
  const amountCents=independentMoneyToCents(req.body.amount);
  const reason=String(req.body.reason||'').trim().slice(0,500);
  const conditionText=String(req.body.condition_text||'').trim().slice(0,4000);
  const method=String(req.body.notification_method||'');
  const language=String(req.body.notification_language||'').toLowerCase();

  if(!Number.isInteger(sourceId)||sourceId<1||
     !Number.isInteger(destinationId)||destinationId<1||
     amountCents===null||amountCents<=0||
     !reason||!conditionText||
     !['email','sms'].includes(method)||
     !['fr','en','de','it','ar'].includes(language)) {
    return res.status(400).json({error:'INVALID_TRANSFER_DATA'});
  }

  try {
    const source=db.prepare(`
      SELECT id,name,email,phone,address,country,account_currency,
             balance_cents,active,notification_method,notification_language
      FROM users WHERE id=?
    `).get(sourceId);

    const destination=db.prepare(`
      SELECT id,reference,holder,holder_email,holder_phone,holder_address,
             country,bank_name,bank_address,currency,balance_cents,status,archived_at
      FROM independent_accounts
      WHERE id=? AND archived_at IS NULL
    `).get(destinationId);

    if(!source) return res.status(404).json({error:'SOURCE_ACCOUNT_NOT_FOUND'});
    if(Number(source.active)!==1) return res.status(409).json({error:'SOURCE_ACCOUNT_INACTIVE'});
    if(!destination) return res.status(404).json({error:'DESTINATION_ACCOUNT_NOT_FOUND'});
    if(destination.status!=='active') return res.status(409).json({error:'DESTINATION_ACCOUNT_INACTIVE'});

    const sourceCurrency=String(source.account_currency||'').trim().toUpperCase();
    const destinationCurrency=String(destination.currency||'').trim().toUpperCase();

    if(!/^[A-Z]{3}$/.test(sourceCurrency)||!/^[A-Z]{3}$/.test(destinationCurrency))
      return res.status(409).json({error:'ACCOUNT_CURRENCY_MISSING'});
    if(Number(source.balance_cents)<amountCents)
      return res.status(409).json({error:'INSUFFICIENT_BALANCE'});

    const exchangeQuote = await independentTransferExchangeQuote(
      sourceCurrency,destinationCurrency,amountCents
    );

    const senderSnapshot={
      user_id:source.id,
      name:source.name,
      email:source.email,
      phone:source.phone||'',
      address:source.address||'',
      country:source.country||'',
      currency:sourceCurrency
    };

    const beneficiarySnapshot={
      account_id:destination.id,
      reference:destination.reference,
      holder:destination.holder,
      email:destination.holder_email||'',
      phone:destination.holder_phone||'',
      address:destination.holder_address||'',
      country:destination.country||'',
      bank_name:destination.bank_name||'',
      bank_address:destination.bank_address||'',
      currency:destinationCurrency
    };

    const timestamp=now();
    const reference='BID-INT-'+timestamp.slice(0,4)+'-'+crypto.randomBytes(5).toString('hex').toUpperCase();

    const create=db.transaction(()=>{
      const currentSource=db.prepare(`
        SELECT balance_cents,active,account_currency FROM users WHERE id=?
      `).get(sourceId);
      const currentDestination=db.prepare(`
        SELECT status,currency,archived_at FROM independent_accounts WHERE id=?
      `).get(destinationId);

      if(!currentSource||Number(currentSource.active)!==1)
        throw new Error('SOURCE_ACCOUNT_INACTIVE');
      if(!currentDestination||currentDestination.status!=='active'||currentDestination.archived_at)
        throw new Error('DESTINATION_ACCOUNT_INACTIVE');
      if(String(currentSource.account_currency||'').toUpperCase()!==sourceCurrency||
         String(currentDestination.currency||'').toUpperCase()!==destinationCurrency)
        throw new Error('CURRENCY_CHANGED');
      if(Number(currentSource.balance_cents)<amountCents)
        throw new Error('INSUFFICIENT_BALANCE');

      const result=db.prepare(`
        INSERT INTO independent_internal_transfers(
          reference,source_user_id,destination_independent_account_id,
          sender_snapshot_json,beneficiary_snapshot_json,amount_cents,currency,
          source_amount_cents,source_currency,beneficiary_amount_cents,
          beneficiary_currency,exchange_rate,exchange_rate_date,exchange_rate_source,
          reason,condition_text,notification_method,notification_language,
          status,created_at,updated_at,created_by
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'preparation',?,?,?)
      `).run(
        reference,sourceId,destinationId,
        JSON.stringify(senderSnapshot),JSON.stringify(beneficiarySnapshot),
        amountCents,sourceCurrency,
        exchangeQuote.source_amount_cents,exchangeQuote.source_currency,
        exchangeQuote.beneficiary_amount_cents,exchangeQuote.beneficiary_currency,
        exchangeQuote.exchange_rate,exchangeQuote.exchange_rate_date,
        exchangeQuote.exchange_rate_source,
        reason,conditionText,method,language,
        timestamp,timestamp,req.session.adminId||null
      );

      db.prepare(`
        INSERT INTO independent_internal_transfer_history(
          transfer_id,old_status,new_status,note,changed_by,created_at
        ) VALUES(?,'','preparation','Dossier créé par administration',?,?)
      `).run(Number(result.lastInsertRowid),req.session.adminId||null,timestamp);

      return Number(result.lastInsertRowid);
    });

    const id=create.immediate();
    res.status(201).json({
      ok:true,id,reference,status:'preparation',
      ...exchangeQuote
    });
  } catch(error) {
    const known=['SOURCE_ACCOUNT_INACTIVE','DESTINATION_ACCOUNT_INACTIVE',
      'CURRENCY_CHANGED','INSUFFICIENT_BALANCE','ACCOUNT_CURRENCY_MISSING',
      'INVALID_AMOUNT','CONVERTED_AMOUNT_OUT_OF_RANGE'];
    if(['EXCHANGE_RATE_UNAVAILABLE','EXCHANGE_RATE_INVALID'].includes(error.message))
      return res.status(503).json({error:error.message});
    if(known.includes(error.message))
      return res.status(409).json({error:error.message});
    console.error('INDEPENDENT_INTERNAL_TRANSFER_CREATE_FAILED',error);
    res.status(500).json({error:'TRANSFER_CREATE_FAILED'});
  }
});

app.patch('/api/admin/independent-internal-transfers/:id/status', adminAuth, (req,res)=>{
  const id=Number(req.params.id);
  const nextStatus=String(req.body.status||'');
  const note=String(req.body.note||'').trim().slice(0,1000);

  if(!Number.isInteger(id)||id<1||
     !independentInternalTransferStatuses.includes(nextStatus)||
     nextStatus==='executed')
    return res.status(400).json({error:'INVALID_STATUS'});

  try {
    const change=db.transaction(()=>{
      const transfer=db.prepare(`
        SELECT * FROM independent_internal_transfers WHERE id=?
      `).get(id);
      if(!transfer) throw new Error('TRANSFER_NOT_FOUND');

      const allowed=independentInternalTransferTransitions[transfer.status]||[];
      if(!allowed.includes(nextStatus)) throw new Error('INVALID_STATUS_TRANSITION');

      const timestamp=now();
      const updated=db.prepare(`
        UPDATE independent_internal_transfers
        SET status=?,updated_at=?
        WHERE id=? AND status=?
      `).run(nextStatus,timestamp,id,transfer.status);

      if(updated.changes!==1) throw new Error('TRANSFER_STATUS_CHANGED');

      db.prepare(`
        INSERT INTO independent_internal_transfer_history(
          transfer_id,old_status,new_status,note,changed_by,created_at
        ) VALUES(?,?,?,?,?,?)
      `).run(id,transfer.status,nextStatus,note,req.session.adminId||null,timestamp);

      // Première transmission : création d'un message dans le portail bénéficiaire.
      if(transfer.status==='preparation'&&nextStatus==='awaiting_conditions'){
        const beneficiary=independentTransferSnapshot(transfer.beneficiary_snapshot_json);
        const sourceAmount=(Number(transfer.source_amount_cents??transfer.amount_cents)/100).toFixed(2);
        const sourceCurrency=transfer.source_currency||transfer.currency;
        const beneficiaryAmount=(Number(transfer.beneficiary_amount_cents??transfer.amount_cents)/100).toFixed(2);
        const beneficiaryCurrency=transfer.beneficiary_currency||transfer.currency;
        const rate=transfer.exchange_rate||'1';
        const rateDate=transfer.exchange_rate_date||'—';
        const language=['fr','en','de','it','ar'].includes(
          String(transfer.notification_language||'').toLowerCase()
        ) ? String(transfer.notification_language).toLowerCase() : 'fr';
        const senderName=independentTransferSnapshot(transfer.sender_snapshot_json).name||'—';

        const incomingMessages={
          fr:{
            title:'Nouveau dossier de virement entrant',
            body:`Dossier ${transfer.reference}. Émetteur : ${senderName}. Débit : ${sourceAmount} ${sourceCurrency}. Crédit bénéficiaire : ${beneficiaryAmount} ${beneficiaryCurrency}. Taux indicatif : ${rate} (${rateDate}). Motif : ${transfer.reason}. Conditions à examiner : ${transfer.condition_text}. Dossier de démonstration, sans confirmation de paiement bancaire.`
          },
          en:{
            title:'New incoming transfer dossier',
            body:`Dossier ${transfer.reference}. Sender: ${senderName}. Debited: ${sourceAmount} ${sourceCurrency}. Beneficiary credit: ${beneficiaryAmount} ${beneficiaryCurrency}. Indicative rate: ${rate} (${rateDate}). Reason: ${transfer.reason}. Conditions to review: ${transfer.condition_text}. Demonstration record only, not a bank payment confirmation.`
          },
          de:{
            title:'Neue eingehende Überweisungsakte',
            body:`Akte ${transfer.reference}. Absender: ${senderName}. Belastung: ${sourceAmount} ${sourceCurrency}. Gutschrift für den Begünstigten: ${beneficiaryAmount} ${beneficiaryCurrency}. Indikativer Wechselkurs: ${rate} (${rateDate}). Verwendungszweck: ${transfer.reason}. Zu prüfende Bedingungen: ${transfer.condition_text}. Demonstrationsakte, keine Bankzahlungsbestätigung.`
          },
          it:{
            title:'Nuovo dossier di bonifico in entrata',
            body:`Dossier ${transfer.reference}. Mittente: ${senderName}. Addebito: ${sourceAmount} ${sourceCurrency}. Accredito al beneficiario: ${beneficiaryAmount} ${beneficiaryCurrency}. Tasso indicativo: ${rate} (${rateDate}). Causale: ${transfer.reason}. Condizioni da esaminare: ${transfer.condition_text}. Dossier dimostrativo, senza conferma di pagamento bancario.`
          },
          ar:{
            title:'ملف تحويل وارد جديد',
            body:`الملف ${transfer.reference}. المرسل: ${senderName}. المبلغ المخصوم: ${sourceAmount} ${sourceCurrency}. المبلغ المستفيد: ${beneficiaryAmount} ${beneficiaryCurrency}. سعر الصرف الاسترشادي: ${rate} (${rateDate}). السبب: ${transfer.reason}. الشروط: ${transfer.condition_text}. هذا سجل تجريبي وليس تأكيد دفع مصرفي.`
          }
        };
        const title=incomingMessages[language].title;
        const body=incomingMessages[language].body;

        db.prepare(`
          INSERT INTO independent_account_messages(
            account_id,related_transfer_id,title,body,language,created_at
          ) VALUES(?,?,?,?,?,?)
        `).run(
          transfer.destination_independent_account_id,
          id,title,body,language,timestamp
        );
      }

      return {old_status:transfer.status,status:nextStatus};
    });

    res.json({ok:true,...change.immediate()});
  } catch(error) {
    if(error.message==='TRANSFER_NOT_FOUND') return res.status(404).json({error:error.message});
    if(['INVALID_STATUS_TRANSITION','TRANSFER_STATUS_CHANGED'].includes(error.message))
      return res.status(409).json({error:error.message});
    console.error('INDEPENDENT_INTERNAL_TRANSFER_STATUS_FAILED',error);
    res.status(500).json({error:'TRANSFER_STATUS_FAILED'});
  }
});

app.post('/api/admin/independent-internal-transfers/:id/execute', adminAuth, async (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1) return res.status(400).json({error:'INVALID_TRANSFER_ID'});

  try {
    const execute=db.transaction(()=>{
      const transfer=db.prepare(`
        SELECT * FROM independent_internal_transfers WHERE id=?
      `).get(id);

      if(!transfer) throw new Error('TRANSFER_NOT_FOUND');
      if(transfer.status!=='conditions_satisfied')
        throw new Error('CONDITIONS_NOT_SATISFIED');

      const source=db.prepare(`
        SELECT id,name,email,phone,balance_cents,account_currency,active
        FROM users WHERE id=?
      `).get(transfer.source_user_id);

      const destination=db.prepare(`
        SELECT * FROM independent_accounts
        WHERE id=? AND archived_at IS NULL
      `).get(transfer.destination_independent_account_id);

      if(!source||Number(source.active)!==1) throw new Error('SOURCE_ACCOUNT_INACTIVE');
      if(!destination||destination.status!=='active') throw new Error('DESTINATION_ACCOUNT_INACTIVE');

      const sourceCurrency=String(transfer.source_currency||transfer.currency||'').toUpperCase();
      const beneficiaryCurrency=String(transfer.beneficiary_currency||transfer.currency||'').toUpperCase();
      const sourceAmount=Number(transfer.source_amount_cents ?? transfer.amount_cents);
      const beneficiaryAmount=Number(transfer.beneficiary_amount_cents ?? transfer.amount_cents);

      if(!/^[A-Z]{3}$/.test(sourceCurrency)||
         !/^[A-Z]{3}$/.test(beneficiaryCurrency)||
         String(source.account_currency||'').toUpperCase()!==sourceCurrency||
         String(destination.currency||'').toUpperCase()!==beneficiaryCurrency)
        throw new Error('CURRENCY_CHANGED');

      if(!Number.isSafeInteger(sourceAmount)||sourceAmount<=0||
         !Number.isSafeInteger(beneficiaryAmount)||beneficiaryAmount<=0)
        throw new Error('INVALID_AMOUNT');

      const timestamp=now();
      const debit=db.prepare(`
        UPDATE users SET balance_cents=balance_cents-?
        WHERE id=? AND active=1 AND account_currency=? AND balance_cents>=?
      `).run(sourceAmount,source.id,sourceCurrency,sourceAmount);

      if(debit.changes!==1) throw new Error('INSUFFICIENT_BALANCE');

      const newSourceBalance=Number(source.balance_cents)-sourceAmount;
      const credit=db.prepare(`
        UPDATE independent_accounts
        SET balance_cents=balance_cents+?,updated_at=?
        WHERE id=? AND status='active' AND archived_at IS NULL AND currency=?
      `).run(beneficiaryAmount,timestamp,destination.id,beneficiaryCurrency);

      if(credit.changes!==1) throw new Error('DESTINATION_ACCOUNT_INACTIVE');

      const updatedDestination=db.prepare(`
        SELECT balance_cents FROM independent_accounts WHERE id=?
      `).get(destination.id);

      db.prepare(`
        INSERT INTO transactions(user_id,kind,label,amount_cents,balance_after_cents,created_at)
        VALUES(?,'debit',?,?,?,?)
      `).run(source.id,'Virement vers compte indépendant #'+transfer.reference,
        -sourceAmount,newSourceBalance,timestamp);

      db.prepare(`
        INSERT INTO independent_account_movements(
          account_id,kind,amount_cents,description,balance_after_cents,created_at,created_by
        ) VALUES(?,'credit',?,?,?,?,?)
      `).run(destination.id,beneficiaryAmount,
        'Crédit reçu — virement BID #'+transfer.reference,
        Number(updatedDestination.balance_cents),timestamp,req.session.adminId||null);

      const language=['fr','en','de','it','ar'].includes(
        String(transfer.notification_language||'').toLowerCase()
      ) ? String(transfer.notification_language).toLowerCase() : 'fr';
      const rate=transfer.exchange_rate||'1';
      const rateDate=transfer.exchange_rate_date||'—';
      const debited=`${(sourceAmount/100).toFixed(2)} ${sourceCurrency}`;
      const credited=`${(beneficiaryAmount/100).toFixed(2)} ${beneficiaryCurrency}`;

      const executionMessages={
        fr:{
          title:'Dossier de virement exécuté',
          body:`Le dossier ${transfer.reference} a été exécuté. Débit émetteur : ${debited}. Crédit sur votre compte : ${credited}. Taux indicatif : ${rate} (${rateDate}). Motif : ${transfer.reason}. Démonstration uniquement, sans confirmation de paiement bancaire.`
        },
        en:{
          title:'Transfer dossier executed',
          body:`Transfer dossier ${transfer.reference} has been processed. Sender debit: ${debited}. Credit to your account: ${credited}. Indicative rate: ${rate} (${rateDate}). Reason: ${transfer.reason}. Demonstration record only, not a bank-issued payment confirmation.`
        },
        de:{
          title:'Überweisungsakte ausgeführt',
          body:`Die Überweisungsakte ${transfer.reference} wurde bearbeitet. Belastung des Absenders: ${debited}. Gutschrift auf Ihrem Konto: ${credited}. Indikativer Wechselkurs: ${rate} (${rateDate}). Verwendungszweck: ${transfer.reason}. Nur zu Demonstrationszwecken, keine bankseitige Zahlungsbestätigung.`
        },
        it:{
          title:'Dossier di bonifico eseguito',
          body:`Il dossier ${transfer.reference} è stato elaborato. Addebito al mittente: ${debited}. Accredito sul tuo conto: ${credited}. Tasso indicativo: ${rate} (${rateDate}). Causale: ${transfer.reason}. Solo a scopo dimostrativo, senza conferma bancaria del pagamento.`
        },
        ar:{
          title:'تم تنفيذ ملف التحويل',
          body:`تمت معالجة ملف التحويل ${transfer.reference}. المبلغ المخصوم: ${debited}. المبلغ المضاف إلى حسابك: ${credited}. سعر الصرف الاسترشادي: ${rate} (${rateDate}). سجل تجريبي فقط وليس تأكيد دفع مصرفي.`
        }
      };
      const messageTitle=executionMessages[language].title;
      const messageBody=executionMessages[language].body;

      db.prepare(`
        INSERT INTO independent_account_messages(
          account_id,related_transfer_id,title,body,language,created_at
        ) VALUES(?,?,?,?,?,?)
      `).run(destination.id,id,messageTitle,messageBody,language,timestamp);

      const statusUpdate=db.prepare(`
        UPDATE independent_internal_transfers
        SET status='executed',updated_at=?,executed_at=?,executed_by=?
        WHERE id=? AND status='conditions_satisfied'
      `).run(timestamp,timestamp,req.session.adminId||null,id);

      if(statusUpdate.changes!==1) throw new Error('TRANSFER_ALREADY_PROCESSED');

      db.prepare(`
        INSERT INTO independent_internal_transfer_history(
          transfer_id,old_status,new_status,note,changed_by,created_at
        ) VALUES(?,'conditions_satisfied','executed','Exécution confirmée par administration',?,?)
      `).run(id,req.session.adminId||null,timestamp);

      return {
        reference:transfer.reference,
        amount_cents:beneficiaryAmount,
        currency:beneficiaryCurrency,
        source_amount_cents:sourceAmount,
        source_currency:sourceCurrency,
        beneficiary_amount_cents:beneficiaryAmount,
        beneficiary_currency:beneficiaryCurrency,
        exchange_rate:transfer.exchange_rate||'1',
        exchange_rate_date:transfer.exchange_rate_date||null,
        exchange_rate_source:transfer.exchange_rate_source||'legacy',
        email:destination.holder_email||'',
        phone:destination.holder_phone||'',
        method:transfer.notification_method,
        language,
        messageBody,
        messageTitle
      };
    });

    const result=execute.immediate();
    let notification={status:'not_configured'};

    try {
      if(result.method==='email'&&result.email) {
        await sendApplicationEmail({
          to:result.email,
          subject:result.messageTitle+' — '+result.reference,
          text:result.messageBody
        });
        notification={status:'sent',method:'email'};
      } else if(result.method==='sms'&&result.phone) {
        await sendInfobipSms({to:result.phone,text:result.messageBody});
        notification={status:'sent',method:'sms'};
      } else {
        notification={status:'unavailable',method:result.method};
      }
    } catch(notificationError) {
      console.error('INDEPENDENT_INTERNAL_TRANSFER_NOTIFICATION_FAILED',notificationError);
      notification={
        status:'failed',
        method:result.method,
        reason:String(notificationError.code||notificationError.message||'NOTIFICATION_FAILED')
      };
    }

    res.json({
      ok:true,
      reference:result.reference,
      status:'executed',
      amount_cents:result.amount_cents,
      currency:result.currency,
      source_amount_cents:result.source_amount_cents,
      source_currency:result.source_currency,
      beneficiary_amount_cents:result.beneficiary_amount_cents,
      beneficiary_currency:result.beneficiary_currency,
      exchange_rate:result.exchange_rate,
      exchange_rate_date:result.exchange_rate_date,
      exchange_rate_source:result.exchange_rate_source,
      notification
    });
  } catch(error) {
    if(error.message==='TRANSFER_NOT_FOUND') return res.status(404).json({error:error.message});
    if(['CONDITIONS_NOT_SATISFIED','SOURCE_ACCOUNT_INACTIVE',
        'DESTINATION_ACCOUNT_INACTIVE','CURRENCY_CHANGED',
        'INSUFFICIENT_BALANCE','TRANSFER_ALREADY_PROCESSED',
        'INVALID_AMOUNT'].includes(error.message))
      return res.status(409).json({error:error.message});
    console.error('INDEPENDENT_INTERNAL_TRANSFER_EXECUTION_FAILED',error);
    res.status(500).json({error:'TRANSFER_EXECUTION_FAILED'});
  }
});



/* BID_INDEPENDENT_TO_INDEPENDENT_TRANSFER_ROUTES_V1 */

const independentAccountTransferTransitions = {
 preparation: ['awaiting_conditions','refused'],
 awaiting_conditions: ['conditions_satisfied','refused'],
 conditions_satisfied: ['awaiting_conditions','refused'],
 executed: [],
 refused: []
};

function independentAccountTransferSnapshot(value) {
 try { return JSON.parse(value || '{}'); }
 catch (_) { return {}; }
}

app.get('/api/admin/independent-account-transfers', adminAuth, (req,res)=>{
 try {
  const transfers = db.prepare(`
   SELECT * FROM independent_account_transfers
   ORDER BY created_at DESC,id DESC LIMIT 300
  `).all();

  const history = db.prepare(`
   SELECT * FROM independent_account_transfer_history
   WHERE transfer_id=? ORDER BY created_at,id
  `);

  res.json({
   ok:true,
   transfers:transfers.map(t=>({
    ...t,
    source:independentAccountTransferSnapshot(t.source_snapshot_json),
    destination:independentAccountTransferSnapshot(t.destination_snapshot_json),
    history:history.all(t.id)
   }))
  });
 } catch(error) {
  console.error('INDEPENDENT_ACCOUNT_TRANSFER_LIST_FAILED',error);
  res.status(500).json({error:'TRANSFER_LIST_FAILED'});
 }
});

app.post('/api/admin/independent-account-transfers', adminAuth, async (req,res)=>{
 const sourceId=Number(req.body.source_account_id);
 const destinationId=Number(req.body.destination_account_id);
 const amountCents=independentMoneyToCents(req.body.amount);
 const reason=String(req.body.reason||'').trim().slice(0,500);
 const conditionText=String(req.body.condition_text||'').trim().slice(0,4000);

 if(!Number.isInteger(sourceId)||sourceId<1||
    !Number.isInteger(destinationId)||destinationId<1||
    sourceId===destinationId||
    amountCents===null||amountCents<=0||
    !reason||!conditionText) {
  return res.status(400).json({error:'INVALID_TRANSFER_DATA'});
 }

 try {
  const source=db.prepare(`
   SELECT id,reference,holder,country,bank_name,currency,balance_cents,status,archived_at
   FROM independent_accounts WHERE id=?
  `).get(sourceId);

  const destination=db.prepare(`
   SELECT id,reference,holder,country,bank_name,currency,balance_cents,status,archived_at
   FROM independent_accounts WHERE id=?
  `).get(destinationId);

  if(!source) return res.status(404).json({error:'SOURCE_ACCOUNT_NOT_FOUND'});
  if(!destination) return res.status(404).json({error:'DESTINATION_ACCOUNT_NOT_FOUND'});
  if(source.status!=='active'||source.archived_at)
   return res.status(409).json({error:'SOURCE_ACCOUNT_INACTIVE'});
  if(destination.status!=='active'||destination.archived_at)
   return res.status(409).json({error:'DESTINATION_ACCOUNT_INACTIVE'});

  const sourceCurrency=String(source.currency||'').trim().toUpperCase();
  const destinationCurrency=String(destination.currency||'').trim().toUpperCase();

  if(!/^[A-Z]{3}$/.test(sourceCurrency)||! /^[A-Z]{3}$/.test(destinationCurrency))
   return res.status(409).json({error:'ACCOUNT_CURRENCY_MISSING'});
  if(Number(source.balance_cents)<amountCents)
   return res.status(409).json({error:'INSUFFICIENT_BALANCE'});

  const exchangeQuote=await independentTransferExchangeQuote(
   sourceCurrency,destinationCurrency,amountCents
  );

  const timestamp=now();
  const reference='BID-IND-'+timestamp.slice(0,4)+'-'+
   crypto.randomBytes(5).toString('hex').toUpperCase();

  const create=db.transaction(()=>{
   const currentSource=db.prepare(`
    SELECT balance_cents,status,currency,archived_at
    FROM independent_accounts WHERE id=?
   `).get(sourceId);
   const currentDestination=db.prepare(`
    SELECT status,currency,archived_at
    FROM independent_accounts WHERE id=?
   `).get(destinationId);

   if(!currentSource||currentSource.status!=='active'||currentSource.archived_at)
    throw new Error('SOURCE_ACCOUNT_INACTIVE');
   if(!currentDestination||currentDestination.status!=='active'||currentDestination.archived_at)
    throw new Error('DESTINATION_ACCOUNT_INACTIVE');
   if(String(currentSource.currency||'').toUpperCase()!==sourceCurrency||
      String(currentDestination.currency||'').toUpperCase()!==destinationCurrency)
    throw new Error('CURRENCY_CHANGED');
   if(Number(currentSource.balance_cents)<amountCents)
    throw new Error('INSUFFICIENT_BALANCE');

   const result=db.prepare(`
    INSERT INTO independent_account_transfers(
     reference,source_account_id,destination_account_id,
     source_snapshot_json,destination_snapshot_json,
     amount_cents,currency,source_amount_cents,source_currency,
     beneficiary_amount_cents,beneficiary_currency,exchange_rate,
     exchange_rate_date,exchange_rate_source,reason,condition_text,status,
     created_at,updated_at,created_by
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'preparation',?,?,?)
   `).run(
    reference,sourceId,destinationId,
    JSON.stringify({
     account_id:source.id,reference:source.reference,
     holder:source.holder,country:source.country,
     bank_name:source.bank_name,currency:sourceCurrency
    }),
    JSON.stringify({
     account_id:destination.id,reference:destination.reference,
     holder:destination.holder,country:destination.country,
     bank_name:destination.bank_name,currency:destinationCurrency
    }),
    amountCents,sourceCurrency,
    exchangeQuote.source_amount_cents,exchangeQuote.source_currency,
    exchangeQuote.beneficiary_amount_cents,exchangeQuote.beneficiary_currency,
    exchangeQuote.exchange_rate,exchangeQuote.exchange_rate_date,
    exchangeQuote.exchange_rate_source,
    reason,conditionText,timestamp,timestamp,req.session.adminId||null
   );

   db.prepare(`
    INSERT INTO independent_account_transfer_history(
     transfer_id,old_status,new_status,note,changed_by,created_at
    ) VALUES(?,'','preparation','Dossier créé par administration',?,?)
   `).run(Number(result.lastInsertRowid),req.session.adminId||null,timestamp);

   return Number(result.lastInsertRowid);
  });

  const id=create.immediate();
  res.status(201).json({
   ok:true,id,reference,status:'preparation',
   ...exchangeQuote
  });
 } catch(error) {
  if(['EXCHANGE_RATE_UNAVAILABLE','EXCHANGE_RATE_INVALID'].includes(error.message))
   return res.status(503).json({error:error.message});
  if(['SOURCE_ACCOUNT_INACTIVE','DESTINATION_ACCOUNT_INACTIVE',
      'CURRENCY_CHANGED','ACCOUNT_CURRENCY_MISSING',
      'CONVERTED_AMOUNT_OUT_OF_RANGE','INSUFFICIENT_BALANCE',
      'INVALID_AMOUNT'].includes(error.message))
   return res.status(409).json({error:error.message});
  console.error('INDEPENDENT_ACCOUNT_TRANSFER_CREATE_FAILED',error);
  res.status(500).json({error:'TRANSFER_CREATE_FAILED'});
 }
});

app.patch('/api/admin/independent-account-transfers/:id/status', adminAuth, (req,res)=>{
 const id=Number(req.params.id);
 const nextStatus=String(req.body.status||'');
 const note=String(req.body.note||'').trim().slice(0,1000);

 if(!Number.isInteger(id)||id<1||
    !Object.prototype.hasOwnProperty.call(independentAccountTransferTransitions,nextStatus)||
    nextStatus==='executed')
  return res.status(400).json({error:'INVALID_STATUS'});

 try {
  const change=db.transaction(()=>{
   const transfer=db.prepare(`
    SELECT * FROM independent_account_transfers WHERE id=?
   `).get(id);
   if(!transfer) throw new Error('TRANSFER_NOT_FOUND');

   const allowed=independentAccountTransferTransitions[transfer.status]||[];
   if(!allowed.includes(nextStatus)) throw new Error('INVALID_STATUS_TRANSITION');

   const timestamp=now();
   const updated=db.prepare(`
    UPDATE independent_account_transfers SET status=?,updated_at=?
    WHERE id=? AND status=?
   `).run(nextStatus,timestamp,id,transfer.status);

   if(updated.changes!==1) throw new Error('TRANSFER_STATUS_CHANGED');

   db.prepare(`
    INSERT INTO independent_account_transfer_history(
     transfer_id,old_status,new_status,note,changed_by,created_at
    ) VALUES(?,?,?,?,?,?)
   `).run(id,transfer.status,nextStatus,note,req.session.adminId||null,timestamp);

   if(nextStatus==='awaiting_conditions' && transfer.status==='preparation') {
    const sourceSnapshot=independentAccountTransferSnapshot(
     transfer.source_snapshot_json
    );
    const messageTitle='Nouveau virement interne à examiner';
    const sourceAmount=(Number(transfer.source_amount_cents??transfer.amount_cents)/100).toFixed(2);
    const sourceCurrency=transfer.source_currency||transfer.currency;
    const beneficiaryAmount=(Number(transfer.beneficiary_amount_cents??transfer.amount_cents)/100).toFixed(2);
    const beneficiaryCurrency=transfer.beneficiary_currency||transfer.currency;
    const messageBody=`Le dossier ${transfer.reference} vous est destiné. Émetteur : ${sourceSnapshot.holder||'Compte indépendant'}. Débit émetteur : ${sourceAmount} ${sourceCurrency}. Crédit prévu sur votre compte : ${beneficiaryAmount} ${beneficiaryCurrency}. Taux indicatif : ${transfer.exchange_rate||'1'} (${transfer.exchange_rate_date||'—'}). Veuillez consulter les conditions du dossier. Cette notification concerne une démonstration interne et ne constitue pas une confirmation de paiement bancaire.`;

    db.prepare(`
     INSERT INTO independent_account_messages(
      account_id,related_transfer_id,title,body,language,created_at
     ) VALUES(?,?,?,?,'fr',?)
    `).run(
     transfer.destination_account_id,
     id,
     messageTitle,
     messageBody,
     timestamp
    );
   }

   return {old_status:transfer.status,status:nextStatus};
  });

  res.json({ok:true,...change.immediate()});
 } catch(error) {
  if(error.message==='TRANSFER_NOT_FOUND')
   return res.status(404).json({error:error.message});
  if(['INVALID_STATUS_TRANSITION','TRANSFER_STATUS_CHANGED'].includes(error.message))
   return res.status(409).json({error:error.message});
  console.error('INDEPENDENT_ACCOUNT_TRANSFER_STATUS_FAILED',error);
  res.status(500).json({error:'TRANSFER_STATUS_FAILED'});
 }
});

app.post('/api/admin/independent-account-transfers/:id/execute', adminAuth, (req,res)=>{
 const id=Number(req.params.id);
 if(!Number.isInteger(id)||id<1)
  return res.status(400).json({error:'INVALID_TRANSFER_ID'});

 try {
  const execute=db.transaction(()=>{
   const transfer=db.prepare(`
    SELECT * FROM independent_account_transfers WHERE id=?
   `).get(id);

   if(!transfer) throw new Error('TRANSFER_NOT_FOUND');
   if(transfer.status!=='conditions_satisfied')
    throw new Error('CONDITIONS_NOT_SATISFIED');

   const source=db.prepare(`
    SELECT * FROM independent_accounts WHERE id=?
   `).get(transfer.source_account_id);
   const destination=db.prepare(`
    SELECT * FROM independent_accounts WHERE id=?
   `).get(transfer.destination_account_id);

   if(!source||source.status!=='active'||source.archived_at)
    throw new Error('SOURCE_ACCOUNT_INACTIVE');
   if(!destination||destination.status!=='active'||destination.archived_at)
    throw new Error('DESTINATION_ACCOUNT_INACTIVE');

   const sourceCurrency=String(transfer.source_currency||transfer.currency||'').toUpperCase();
   const beneficiaryCurrency=String(transfer.beneficiary_currency||transfer.currency||'').toUpperCase();
   const sourceAmount=Number(transfer.source_amount_cents ?? transfer.amount_cents);
   const beneficiaryAmount=Number(transfer.beneficiary_amount_cents ?? transfer.amount_cents);

   if(!/^[A-Z]{3}$/.test(sourceCurrency)||
      !/^[A-Z]{3}$/.test(beneficiaryCurrency)||
      String(source.currency||'').toUpperCase()!==sourceCurrency||
      String(destination.currency||'').toUpperCase()!==beneficiaryCurrency)
    throw new Error('CURRENCY_CHANGED');
   if(!Number.isSafeInteger(sourceAmount)||sourceAmount<=0||
      !Number.isSafeInteger(beneficiaryAmount)||beneficiaryAmount<=0)
    throw new Error('INVALID_AMOUNT');

   const timestamp=now();

   const debit=db.prepare(`
    UPDATE independent_accounts
    SET balance_cents=balance_cents-?,updated_at=?
    WHERE id=? AND status='active' AND archived_at IS NULL
      AND currency=? AND balance_cents>=?
   `).run(sourceAmount,timestamp,source.id,sourceCurrency,sourceAmount);

   if(debit.changes!==1) throw new Error('INSUFFICIENT_BALANCE');

   const credit=db.prepare(`
    UPDATE independent_accounts
    SET balance_cents=balance_cents+?,updated_at=?
    WHERE id=? AND status='active' AND archived_at IS NULL
      AND currency=?
   `).run(beneficiaryAmount,timestamp,destination.id,beneficiaryCurrency);

   if(credit.changes!==1) throw new Error('DESTINATION_ACCOUNT_INACTIVE');

   const sourceAfter=db.prepare(`
    SELECT balance_cents FROM independent_accounts WHERE id=?
   `).get(source.id);
   const destinationAfter=db.prepare(`
    SELECT balance_cents FROM independent_accounts WHERE id=?
   `).get(destination.id);

   db.prepare(`
    INSERT INTO independent_account_movements(
     account_id,kind,amount_cents,description,balance_after_cents,created_at,created_by
    ) VALUES(?,'debit',?,?,?,?,?)
   `).run(
    source.id,sourceAmount,'Virement sortant BID — '+transfer.reference,
    Number(sourceAfter.balance_cents),timestamp,req.session.adminId||null
   );

   db.prepare(`
    INSERT INTO independent_account_movements(
     account_id,kind,amount_cents,description,balance_after_cents,created_at,created_by
    ) VALUES(?,'credit',?,?,?,?,?)
   `).run(
    destination.id,beneficiaryAmount,'Virement entrant BID — '+transfer.reference,
    Number(destinationAfter.balance_cents),timestamp,req.session.adminId||null
   );

   const statusUpdate=db.prepare(`
    UPDATE independent_account_transfers
    SET status='executed',updated_at=?,executed_at=?,executed_by=?
    WHERE id=? AND status='conditions_satisfied'
   `).run(timestamp,timestamp,req.session.adminId||null,id);

   if(statusUpdate.changes!==1) throw new Error('TRANSFER_ALREADY_PROCESSED');

   db.prepare(`
    INSERT INTO independent_account_transfer_history(
     transfer_id,old_status,new_status,note,changed_by,created_at
    ) VALUES(?,'conditions_satisfied','executed',
     'Débit et crédit enregistrés par administration',?,?)
   `).run(id,req.session.adminId||null,timestamp);

   const messageTitle='Virement interne exécuté';
   const messageBody=`Le dossier ${transfer.reference} a été exécuté dans cette démonstration interne. Débit émetteur : ${(sourceAmount/100).toFixed(2)} ${sourceCurrency}. Crédit bénéficiaire : ${(beneficiaryAmount/100).toFixed(2)} ${beneficiaryCurrency}. Taux indicatif : ${transfer.exchange_rate||'1'} (${transfer.exchange_rate_date||'—'}). Ce mouvement ne constitue pas une confirmation de paiement bancaire.`;

   db.prepare(`
    INSERT INTO independent_account_messages(
     account_id,related_transfer_id,title,body,language,created_at
    ) VALUES(?,?,?,?, 'fr',?)
   `).run(destination.id,id,messageTitle,messageBody,timestamp);

   return {
    reference:transfer.reference,
    amount_cents:beneficiaryAmount,
    currency:beneficiaryCurrency,
    source_amount_cents:sourceAmount,
    source_currency:sourceCurrency,
    beneficiary_amount_cents:beneficiaryAmount,
    beneficiary_currency:beneficiaryCurrency,
    exchange_rate:transfer.exchange_rate||'1',
    exchange_rate_date:transfer.exchange_rate_date||null,
    exchange_rate_source:transfer.exchange_rate_source||'legacy',
    source_balance_cents:Number(sourceAfter.balance_cents),
    destination_balance_cents:Number(destinationAfter.balance_cents)
   };
  });

  res.json({ok:true,status:'executed',...execute.immediate()});
 } catch(error) {
  if(error.message==='TRANSFER_NOT_FOUND')
   return res.status(404).json({error:error.message});
  if(['CONDITIONS_NOT_SATISFIED','SOURCE_ACCOUNT_INACTIVE',
      'DESTINATION_ACCOUNT_INACTIVE','CURRENCY_CHANGED',
      'INSUFFICIENT_BALANCE','TRANSFER_ALREADY_PROCESSED',
      'INVALID_AMOUNT'].includes(error.message))
   return res.status(409).json({error:error.message});
  console.error('INDEPENDENT_ACCOUNT_TRANSFER_EXECUTION_FAILED',error);
  res.status(500).json({error:'TRANSFER_EXECUTION_FAILED'});
 }
});


/* BID_INDEPENDENT_HOLDER_PORTAL_V1 — données du titulaire */

function independentHolderAccount(req) {
  if(req.session.independentBankSlug !==
     independentBankSlug(req.independentAccount.country,req.independentAccount.bank_name))
    return null;

  return db.prepare(`
    SELECT * FROM independent_accounts
    WHERE id=? AND status='active' AND archived_at IS NULL
  `).get(req.independentAccountId) || null;
}

app.get('/api/independent-account/portal',independentAccountAuth,(req,res)=>{
  try {
    const account=independentHolderAccount(req);
    if(!account)return res.status(403).json({error:'ACCOUNT_UNAVAILABLE'});

    const externalTransfers=db.prepare(`
      SELECT id,beneficiary_name,beneficiary_country,bank_name,
             amount_cents,currency,reason,status,created_at,updated_at,completed_at
      FROM external_transfers
      WHERE source_independent_account_id=?
      ORDER BY created_at DESC,id DESC
      LIMIT 200
    `).all(account.id);

    const independentOutgoingTransfers=db.prepare(`
      SELECT id,reference,destination_snapshot_json,amount_cents,
             currency,source_amount_cents,source_currency,
             beneficiary_amount_cents,beneficiary_currency,
             exchange_rate,exchange_rate_date,exchange_rate_source,
             reason,status,created_at,updated_at,executed_at
      FROM independent_account_transfers
      WHERE source_account_id=?
      ORDER BY created_at DESC,id DESC
      LIMIT 200
    `).all(account.id).map(t=>{
      const destination=independentAccountTransferSnapshot(
        t.destination_snapshot_json
      );
      return {
        ...t,
        id:t.reference,
        amount_cents:t.source_amount_cents??t.amount_cents,
        currency:t.source_currency||t.currency,
        beneficiary_name:destination.holder||destination.reference||'Compte indépendant',
        beneficiary_country:(destination.bank_name||'')+
          (destination.country?' · '+destination.country:''),
        bank_name:destination.bank_name||'',
        completed_at:t.executed_at||null,
        transfer_type:'independent_to_independent'
      };
    });

    const transfers=[
      ...externalTransfers,
      ...independentOutgoingTransfers
    ].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))
      || String(b.id).localeCompare(String(a.id))).slice(0,200);

    const legacyIncomingTransfers=db.prepare(`
      SELECT id,reference,sender_snapshot_json,beneficiary_snapshot_json,
             amount_cents,currency,source_amount_cents,source_currency,
             beneficiary_amount_cents,beneficiary_currency,
             exchange_rate,exchange_rate_date,exchange_rate_source,
             reason,condition_text,status,created_at,updated_at
      FROM independent_internal_transfers
      WHERE destination_independent_account_id=?
        AND status IN ('preparation','awaiting_conditions','conditions_satisfied','executed','refused')
      ORDER BY created_at DESC,id DESC
      LIMIT 100
    `).all(account.id).map(t=>({
      ...t,
      amount_cents:t.beneficiary_amount_cents??t.amount_cents,
      currency:t.beneficiary_currency||t.currency,
      transfer_type:'client_to_independent',
      sender:independentTransferSnapshot(t.sender_snapshot_json),
      beneficiary:independentTransferSnapshot(t.beneficiary_snapshot_json)
    }));

    const independentIncomingTransfers=db.prepare(`
      SELECT id,reference,source_snapshot_json,destination_snapshot_json,
             amount_cents,currency,source_amount_cents,source_currency,
             beneficiary_amount_cents,beneficiary_currency,
             exchange_rate,exchange_rate_date,exchange_rate_source,
             reason,condition_text,status,created_at,updated_at
      FROM independent_account_transfers
      WHERE destination_account_id=?
        AND status IN ('preparation','awaiting_conditions','conditions_satisfied','executed','refused')
      ORDER BY created_at DESC,id DESC
      LIMIT 100
    `).all(account.id).map(t=>{
      const source=independentAccountTransferSnapshot(t.source_snapshot_json);
      const destination=independentAccountTransferSnapshot(t.destination_snapshot_json);
      return {
        ...t,
        amount_cents:t.beneficiary_amount_cents??t.amount_cents,
        currency:t.beneficiary_currency||t.currency,
        transfer_type:'independent_to_independent',
        sender:{name:source.holder||source.reference||'Compte indépendant'},
        beneficiary:{
          name:destination.holder||destination.reference||'Compte indépendant',
          holder:destination.holder||''
        }
      };
    });

    const incomingTransfers=[
      ...legacyIncomingTransfers,
      ...independentIncomingTransfers
    ].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))
      || Number(b.id)-Number(a.id)).slice(0,100);

    const messages=db.prepare(`
      SELECT id,related_transfer_id,title,body,language,created_at,read_at
      FROM independent_account_messages
      WHERE account_id=?
      ORDER BY created_at DESC,id DESC
      LIMIT 100
    `).all(account.id);

    const movements=db.prepare(`
      SELECT kind,amount_cents,description,created_at
      FROM independent_account_movements
      WHERE account_id=?
      ORDER BY created_at DESC,id DESC
      LIMIT 100
    `).all(account.id);

    const statusLabels={
      pending_verification:'En attente de vérification',
      verified:'Vérifié',
      processing:'En cours de traitement',
      completed:'Terminé',
      failed:'Échoué',
      cancelled:'Annulé',
      preparation:'Préparation',
      awaiting_conditions:'Transmis / en attente',
      conditions_satisfied:'Conditions validées',
      executed:'Exécuté (simulation)',
      refused:'Refusé'
    };

    const notifications=[
      ...transfers.map(t=>({
        type:'transfer',
        title:'Virement externe #'+t.id,
        message:(statusLabels[t.status]||t.status)+' — '+t.beneficiary_name,
        date:t.updated_at||t.created_at,
        status:t.status
      })),
      ...incomingTransfers.map(t=>({
        type:'incoming',
        title:'Virement entrant '+t.reference,
        message:(t.status==='awaiting_conditions'?'Conditions à examiner':
          t.status==='conditions_satisfied'?'Conditions validées':
          t.status==='executed'?'Dossier exécuté':'Dossier refusé')+
          ' — '+(t.sender.name||'Émetteur'),
        date:t.updated_at||t.created_at,
        status:t.status
      })),
      ...messages.map(m=>({
        type:'message',
        title:m.title,
        message:m.body,
        date:m.created_at,
        status:m.read_at?'read':'unread'
      })),
      ...movements.map(m=>({
        type:'movement',
        title:m.kind==='credit'?'Crédit enregistré':m.kind==='debit'?'Débit enregistré':'Ouverture du compte',
        message:m.description,
        date:m.created_at,
        status:'recorded'
      }))
    ].sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,100);

    res.json({
      ok:true,
      transfers:transfers.map(t=>({
        ...t,
        status_label:statusLabels[t.status]||t.status
      })),
      incoming_transfers:incomingTransfers.map(t=>({
        ...t,
        status_label:t.status==='awaiting_conditions'?'Conditions à examiner':
          t.status==='conditions_satisfied'?'Conditions validées':
          t.status==='executed'?'Exécuté':'Refusé'
      })),
      messages,
      notifications
    });
  } catch(error) {
    console.error('INDEPENDENT_HOLDER_PORTAL_FAILED',error);
    res.status(500).json({error:'PORTAL_LOAD_FAILED'});
  }
});

app.get('/api/independent-account/statement.pdf',independentAccountAuth,(req,res)=>{
  try {
    const row=independentHolderAccount(req);
    if(!row)return res.status(403).json({error:'ACCOUNT_UNAVAILABLE'});

    const account=independentAccountWithCoordinates(row);
    const from=String(req.query.from||'0001-01-01').slice(0,10);
    const to=String(req.query.to||now().slice(0,10)).slice(0,10);

    if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||
       !/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)
      return res.status(400).json({error:'INVALID_PERIOD'});

    const before=db.prepare(`
      SELECT balance_after_cents
      FROM independent_account_movements
      WHERE account_id=? AND substr(created_at,1,10)<?
      ORDER BY created_at DESC,id DESC LIMIT 1
    `).get(account.id,from);

    const movements=db.prepare(`
      SELECT * FROM independent_account_movements
      WHERE account_id=? AND substr(created_at,1,10)>=?
        AND substr(created_at,1,10)<=?
      ORDER BY created_at,id
    `).all(account.id,from,to);

    const opening=before?before.balance_after_cents:0;
    const closing=movements.length
      ?movements[movements.length-1].balance_after_cents
      :opening;

    const fmt=n=>new Intl.NumberFormat('fr-FR',{
      minimumFractionDigits:2,
      maximumFractionDigits:2
    }).format(n/100)+' '+account.currency;

    res.setHeader('Content-Type','application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="releve-interne-${account.reference}.pdf"`
    );

    const doc=new PDFDocument({margin:48,size:'A4'});
    doc.pipe(res);

    doc.fillColor('#123b35').fontSize(18)
      .text('RELEVÉ INTERNE DE DÉMONSTRATION',{align:'center'});
    doc.moveDown(.3).fillColor('#a12626').fontSize(10)
      .text('DOCUMENT NON OFFICIEL — NON ÉMIS NI VALIDÉ PAR LA BANQUE — NON UTILISABLE POUR UN PAIEMENT',{align:'center'});
    doc.moveDown().fillColor('#222').fontSize(10);

    doc.text('Établissement référencé : '+account.bank_name);
    doc.text('Adresse de référence : '+(account.bank_address||'Non renseignée'));
    doc.text('Titulaire : '+account.holder);
    doc.text('Pays : '+account.country);
    doc.text('Référence interne : '+account.reference);
    doc.text('Devise : '+account.currency);
    doc.text('IBAN déclaré (non vérifié) : '+(account.iban||'Non renseigné'));
    doc.text('BIC / SWIFT déclaré (non vérifié) : '+(account.swift||'Non renseigné'));
    doc.text('Période : '+from+' au '+to);

    doc.moveDown().text('Solde d’ouverture : '+fmt(opening));
    doc.moveDown(.5).fontSize(9)
      .text('Date | Type | Description | Montant | Solde après opération');
    doc.moveTo(48,doc.y+4).lineTo(547,doc.y+4).stroke();
    doc.moveDown(.6);

    for(const m of movements){
      const label=m.kind==='opening'?'Ouverture':
        m.kind==='credit'?'Crédit':'Débit';
      const amount=(m.kind==='debit'?'-':'+')+fmt(m.amount_cents);

      doc.fontSize(8).fillColor('#222').text(
        `${m.created_at.slice(0,10)} | ${label} | ${m.description} | ${amount} | ${fmt(m.balance_after_cents)}`,
        {width:499}
      );

      if(doc.y>720){
        doc.addPage();
        doc.fontSize(8);
      }
    }

    doc.moveDown().fontSize(11).fillColor('#123b35')
      .text('Solde de clôture : '+fmt(closing));
    doc.moveDown().fontSize(8).fillColor('#a12626')
      .text('Ce document est un relevé interne de démonstration. Il ne constitue pas un relevé bancaire officiel, ne prouve aucun dépôt auprès de la banque référencée et ne permet aucune opération de paiement.');

    doc.end();
  } catch(error) {
    console.error('INDEPENDENT_HOLDER_STATEMENT_FAILED',error);
    if(!res.headersSent)res.status(500).json({error:'STATEMENT_GENERATION_FAILED'});
    else res.destroy(error);
  }
});


/* BID_REMITTANCE_MODULE_V1 — routes isolées */
const REMITTANCE_COUNTRIES_V1 = [
 'Maroc','Cameroun','France','Émirats arabes unis','Canada',
 'États-Unis','Israël','Royaume-Uni','Îles Caïmans',
 'Arabie saoudite','Qatar'
];
const REMITTANCE_CURRENCIES_V1 = [
 'USD','EUR','CAD','MAD','XAF','AED','ILS','GBP','KYD','SAR','QAR'
];
const RemittanceRandom = (bytes=16) =>
 crypto.randomBytes(bytes).toString('hex');
const RemittanceEscape = value => String(value ?? '').replace(
 /[&<>"']/g, ch => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
 })[ch]
);

app.post('/api/admin/remittances',adminAuth,(req,res)=>{
 try {
  const b=req.body||{};
  const required=['sender_name','sender_country','recipient_name','recipient_country','currency'];
  for(const key of required){
   if(!String(b[key]||'').trim()) return res.status(400).json({error:'MISSING_'+key.toUpperCase()});
  }
  if(!REMITTANCE_COUNTRIES_V1.includes(String(b.sender_country)) ||
     !REMITTANCE_COUNTRIES_V1.includes(String(b.recipient_country)))
   return res.status(400).json({error:'INVALID_COUNTRY'});
  if(!REMITTANCE_CURRENCIES_V1.includes(String(b.currency)))
   return res.status(400).json({error:'INVALID_CURRENCY'});
  const amount=Number(b.amount);
  if(!Number.isFinite(amount)||amount<=0||amount>100000000)
   return res.status(400).json({error:'INVALID_AMOUNT'});
  const amountCents=Math.round(amount*100);
  const reference='SIM-'+Date.now().toString(36).toUpperCase()+'-'+RemittanceRandom(3).toUpperCase();
  const code=RemittanceRandom(5).toUpperCase();
  const token=RemittanceRandom(24);
  const timestamp=now();
  const result=db.prepare(`
   INSERT INTO remittance
   (reference,code,tracking_token,sender_name,sender_country,sender_phone,
    sender_email,recipient_name,recipient_country,recipient_phone,amount_cents,
    currency,agency_name,agency_address,condition_text,condition_date,status,created_at,updated_at)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
   reference,code,token,String(b.sender_name).trim(),String(b.sender_country),
   String(b.sender_phone||'').trim(),String(b.sender_email||'').trim(),
   String(b.recipient_name).trim(),String(b.recipient_country),
   String(b.recipient_phone||'').trim(),amountCents,String(b.currency),
   String(b.agency_name||'Point de service').trim(),
   String(b.agency_address||'Adresse d’exemple — non vérifiée').trim(),
   String(b.condition_text||'').trim(),b.condition_date||null,
   'Simulation créée',timestamp,timestamp
  );
  db.prepare(`
   INSERT INTO remittance_history(remittance_id,event_type,description,event_date)
   VALUES (?,?,?,?)
  `).run(result.lastInsertRowid,'creation',
   'Création de la simulation. Aucune opération financière réelle.',timestamp);
  res.status(201).json({
   ok:true,id:result.lastInsertRowid,reference,code:code,
   tracking_url:`${PUBLIC_BASE_URL}/transfert/${token}`,
   notice:'Simulation sans valeur de transfert.'
  });
 } catch(error) {
  console.error('[ REMITTANCE CREATE]',error);
  res.status(500).json({error:'SIMULATION_CREATE_FAILED'});
 }
});

app.get('/api/admin/remittances',adminAuth,(req,res)=>{
 const rows=db.prepare(`
  SELECT * FROM remittance ORDER BY id DESC
 `).all();
 res.json({ok:true,simulations:rows});
});

app.get('/api/admin/remittances/:id/history',adminAuth,(req,res)=>{
 const row=db.prepare('SELECT id FROM remittance WHERE id=?')
  .get(Number(req.params.id));
 if(!row)return res.status(404).json({error:'NOT_FOUND'});
 const history=db.prepare(`
  SELECT event_type,description,event_date
  FROM remittance_history WHERE remittance_id=?
  ORDER BY event_date DESC,id DESC
 `).all(row.id);
 res.json({ok:true,history});
});

app.patch('/api/admin/remittances/:id',adminAuth,(req,res)=>{
 try {
  const id=Number(req.params.id);
  const current=db.prepare('SELECT * FROM remittance WHERE id=?').get(id);
  if(!current)return res.status(404).json({error:'NOT_FOUND'});
  const b=req.body||{};
  const allowed=['Simulation créée','En cours','Suspendue','Clôturée'];
  const status=b.status===undefined?current.status:String(b.status);
  if(!allowed.includes(status))return res.status(400).json({error:'INVALID_STATUS'});
  const condition=b.condition_text===undefined?current.condition_text:String(b.condition_text).slice(0,2000);
  const conditionDate=b.condition_date===undefined?current.condition_date:(b.condition_date||null);
  const timestamp=now();
  db.prepare(`
   UPDATE remittance
   SET status=?,condition_text=?,condition_date=?,updated_at=?
   WHERE id=?
  `).run(status,condition,conditionDate,timestamp,id);
  const addHistory=db.prepare(`
   INSERT INTO remittance_history(remittance_id,event_type,description,event_date)
   VALUES (?,?,?,?)
  `);
  if(status!==current.status)
   addHistory.run(id,'status',`Statut  : ${status}`,timestamp);
  if(condition!==current.condition_text || conditionDate!==current.condition_date)
   addHistory.run(id,'condition',`Condition  mise à jour : ${condition||'Aucune'}${conditionDate?' — Date : '+conditionDate:''}`,timestamp);
  res.json({ok:true});
 } catch(error) {
  console.error('[REMITTANCE UPDATE]',error);
  res.status(500).json({error:'UPDATE_FAILED'});
 }
});

app.get('/api/admin/remittances/:id/pdf',adminAuth,(req,res)=>{
 const row=db.prepare('SELECT * FROM remittance WHERE id=?')
  .get(Number(req.params.id));
 if(!row)return res.status(404).json({error:'NOT_FOUND'});
 res.setHeader('Content-Type','application/pdf');
 res.setHeader('Content-Disposition',`attachment; filename="-${row.reference}.pdf"`);
 const doc=new PDFDocument({size:'A4',margin:48});
 doc.pipe(res);
 doc.fontSize(22).fillColor('#243b53').text('TRANSFERT INTERNATIONAL');
 doc.moveDown(0.5);
 doc.fontSize(13).fillColor('#b42318')
  .text('TRANSFERT WESTERN UNION',{align:'center'});
 doc.moveDown();
 doc.fontSize(11).fillColor('#222');
 doc.text(`Référence : ${row.reference}`);
 doc.text(`Code : ${row.code}`);
 doc.text(`Date de création : ${row.created_at}`);
 doc.moveDown();
 doc.fontSize(15).text('Expéditeur');
 doc.fontSize(11).text(`Nom : ${row.sender_name}`);
 doc.text(`Pays : ${row.sender_country}`);
 doc.text(`Téléphone : ${row.sender_phone||'Non renseigné'}`);
 doc.text(`Courriel : ${row.sender_email||'Non renseigné'}`);
 doc.moveDown();
 doc.fontSize(15).text('Bénéficiaire');
 doc.fontSize(11).text(`Nom : ${row.recipient_name}`);
 doc.text(`Pays : ${row.recipient_country}`);
 doc.text(`Téléphone : ${row.recipient_phone||'Non renseigné'}`);
 doc.moveDown();
 doc.fontSize(15).text('Données');
 doc.fontSize(11).text(`Montant indicatif : ${(row.amount_cents/100).toFixed(2)} ${row.currency}`);
 doc.text(`Point de service : ${row.agency_name}`);
 doc.text(`Adresse : ${row.agency_address}`);
 doc.text(`Statut : ${row.status}`);
 doc.text(`Condition : ${row.condition_text||'Aucune'}`);
 doc.text(`Date de condition : ${row.condition_date||'Non définie'}`);
 doc.moveDown(2);
 doc.fontSize(12).fillColor('#b42318')
  .text('DOCUMENT. transfert  effectué. fonds  envoyé, reçu ou mis à disposition. Ce document est une preuve de paiement,  une confirmation de transfert. Western Union.',{align:'justify'});
 doc.end();
});


/* BID_DOCUMENTARY_CREDIT_MODULE_V1 — ADMIN API */

const LC_STATUSES_V1 = [
 'EN_REVISION',
 'APPROUVE_INTERNE',
 'REFUSE',
 'ARCHIVE'
];

const LC_FIELDS_V1 = [
 'country','language',
 'issuer_bank','issuer_address','issuer_bic','issuer_branch',
 'applicant_name','beneficiary_name','beneficiary_country',
 'applicant_bank','beneficiary_bank',
 'currency','issue_date','expiry_date','presentation_place',
 'credit_type','applicable_rules',
 'advising_bank','advising_bank_bic',
 'confirming_bank','confirming_bank_bic',
 'nominated_bank','nominated_bank_bic',
 'available_by','drafts_at','partial_shipments','transshipment',
 'place_of_receipt','port_of_loading','port_of_discharge',
 'final_destination','latest_shipment_date','incoterms',
 'presentation_period_days','confirmation_instructions',
 'bank_charges','amount_tolerance','head_foreign',
 'goods_description','required_documents','terms_conditions',
 'approval_name','approval_reference'
];

const LC_REFERENCE_V1 = () =>
 'LC-' + new Date().getFullYear() + '-' +
 crypto.randomBytes(5).toString('hex').toUpperCase();

app.post('/api/admin/documentary-credits',adminAuth,(req,res)=>{
 try {
  const b=req.body||{};
  const required=['issuer_bank','applicant_name','beneficiary_name','currency'];

  for(const key of required){
   if(!String(b[key]||'').trim())
    return res.status(400).json({error:'MISSING_'+key.toUpperCase()});
  }

  const amount=Number(b.amount);
  if(!Number.isFinite(amount)||amount<=0||amount>100000000000)
   return res.status(400).json({error:'INVALID_AMOUNT'});

  const currency=String(b.currency).trim().toUpperCase();
  if(!/^[A-Z]{3}$/.test(currency))
   return res.status(400).json({error:'INVALID_CURRENCY'});

  const timestamp=now();
  const reference=LC_REFERENCE_V1();
  const verificationToken=crypto.randomBytes(24).toString('hex');

  const values=LC_FIELDS_V1.map(key=>
   String(b[key]??'').trim().slice(0,10000)
  );

  const columns=LC_FIELDS_V1.join(',');
  const placeholders=LC_FIELDS_V1.map(()=>'?').join(',');

  const result=db.prepare(`
   INSERT INTO documentary_credits
   (reference,${columns},amount,status,created_at,updated_at)
   VALUES (?,${placeholders},?,?,?)
  `).run(reference,...values,amount,timestamp,timestamp);

  db.prepare(`
   UPDATE documentary_credits SET verification_token=? WHERE id=?
  `).run(verificationToken,result.lastInsertRowid);

  db.prepare(`
   INSERT INTO documentary_credit_history
   (credit_id,event_type,description,event_date)
   VALUES (?,?,?,?)
  `).run(
   result.lastInsertRowid,
   'CREATION',
   'Création du dossier LC.',
   timestamp
  );

  res.status(201).json({
   ok:true,
   id:result.lastInsertRowid,
   reference,
   status:'BROUILLON',
   verification_url:`https://bid-developpement.com/verification-lc/${verificationToken}`,
   notice:'Dossier de lettre de crédit documentaire enregistré.'
  });
 } catch(error) {
  console.error('[LC CREATE]',error);
  res.status(500).json({error:'LC_CREATE_FAILED'});
 }
});

app.get('/api/admin/documentary-credits',adminAuth,(req,res)=>{
 try {
  const rows=db.prepare(`
   SELECT id,reference,country,issuer_bank,applicant_name,
    beneficiary_name,beneficiary_country,beneficiary_bank,amount,currency,status,created_at,updated_at
   FROM documentary_credits
   ORDER BY id DESC
  `).all();

  res.json({ok:true,credits:rows});
 } catch(error) {
  console.error('[LC LIST]',error);
  res.status(500).json({error:'LC_LIST_FAILED'});
 }
});

app.get('/api/admin/documentary-credits/:id',adminAuth,(req,res)=>{
 try {
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1)
   return res.status(400).json({error:'INVALID_ID'});

  const row=db.prepare(`
   SELECT * FROM documentary_credits WHERE id=?
  `).get(id);

  if(!row)return res.status(404).json({error:'LC_NOT_FOUND'});

  res.json({ok:true,credit:row});
 } catch(error) {
  console.error('[LC DETAIL]',error);
  res.status(500).json({error:'LC_LOAD_FAILED'});
 }
});

app.patch('/api/admin/documentary-credits/:id',adminAuth,(req,res)=>{
 try {
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1)
   return res.status(400).json({error:'INVALID_ID'});

  const current=db.prepare(`
   SELECT * FROM documentary_credits WHERE id=?
  `).get(id);

  if(!current)return res.status(404).json({error:'LC_NOT_FOUND'});

  const b=req.body||{};
  const changes=[];
  const values=[];
  const descriptions=[];

  for(const key of LC_FIELDS_V1){
   if(b[key]===undefined)continue;
   const value=String(b[key]??'').trim().slice(0,10000);
   if(value!==String(current[key]??'')){
    changes.push(`${key}=?`);
    values.push(value);
    descriptions.push(key+' modifié');
   }
  }

  if(b.amount!==undefined){
   const amount=Number(b.amount);
   if(!Number.isFinite(amount)||amount<=0||amount>100000000000)
    return res.status(400).json({error:'INVALID_AMOUNT'});
   if(amount!==Number(current.amount)){
    changes.push('amount=?');
    values.push(amount);
    descriptions.push('Montant modifié');
   }
  }

  if(b.status!==undefined){
   const status=String(b.status);
   if(!LC_STATUSES_V1.includes(status))
    return res.status(400).json({error:'INVALID_STATUS'});
   if(status!==current.status){
    changes.push('status=?');
    values.push(status);
    descriptions.push('Statut changé : '+status);
   }
  }

  if(!changes.length)
   return res.json({ok:true,unchanged:true});

  const timestamp=now();
  changes.push('updated_at=?');
  values.push(timestamp,id);

  db.prepare(`
   UPDATE documentary_credits
   SET ${changes.join(',')}
   WHERE id=?
  `).run(...values);

  db.prepare(`
   INSERT INTO documentary_credit_history
   (credit_id,event_type,description,event_date)
   VALUES (?,?,?,?)
  `).run(id,'MODIFICATION',descriptions.join(' ; '),timestamp);

  res.json({ok:true});
 } catch(error) {
  console.error('[LC UPDATE]',error);
  res.status(500).json({error:'LC_UPDATE_FAILED'});
 }
});

app.get('/api/admin/documentary-credits/:id/history',adminAuth,(req,res)=>{
 try {
  const id=Number(req.params.id);
  const row=db.prepare(`
   SELECT id FROM documentary_credits WHERE id=?
  `).get(id);

  if(!row)return res.status(404).json({error:'LC_NOT_FOUND'});

  const history=db.prepare(`
   SELECT event_type,description,event_date
   FROM documentary_credit_history
   WHERE credit_id=?
   ORDER BY event_date DESC,id DESC
  `).all(id);

  res.json({ok:true,history});
 } catch(error) {
  console.error('[LC HISTORY]',error);
  res.status(500).json({error:'LC_HISTORY_FAILED'});
 }
});


/* BID_LC_PDF_AND_PUBLIC_VERIFICATION_V1 */

async function generateDocumentaryCreditPdf(row) {
 const verificationUrl =
  'https://bid-developpement.com/verification-lc/' +
  encodeURIComponent(row.verification_token);

 const qrBuffer = await QRCode.toBuffer(verificationUrl,{
  width:180,
  margin:2,
  errorCorrectionLevel:'M'
 });

 const fontPath=path.join(__dirname,'fonts','NotoSansArabic[wdth,wght].ttf');
 const doc=new PDFDocument({size:'A4',margin:48});
 const chunks=[];

 const finished=new Promise((resolve,reject)=>{
  doc.on('data',chunk=>chunks.push(chunk));
  doc.on('end',()=>resolve(Buffer.concat(chunks)));
  doc.on('error',reject);
 });

 doc.font(fontPath);
 doc.fillColor('#243b53').fontSize(19)
  .text('DOSSIER DE LETTRE DE CRÉDIT DOCUMENTAIRE',{align:'center'});
 doc.moveDown(0.35);
 doc.fillColor('#b42318').fontSize(12)
  .text('',{align:'center'});
 doc.moveDown();


 const section=(title)=>{
  doc.moveDown(0.6);
  doc.fillColor('#243b53').fontSize(12).text(title);
  doc.moveTo(48,doc.y+3).lineTo(547,doc.y+3)
   .strokeColor('#aab4c0').stroke();
  doc.moveDown(0.5);
 };
 const field=(label,value)=>{
  doc.fillColor('#555').fontSize(9).text(label.toUpperCase());
  doc.fillColor('#222').fontSize(10)
   .text(String(value||'Non renseigné'),{width:495});
  doc.moveDown(0.35);
 };

 section('BANQUE ÉMETTRICE DÉCLARÉE');
 field('Établissement',row.issuer_bank);
 field('Adresse',row.issuer_address);
 field('BIC / SWIFT',row.issuer_bic);
 field('Agence',row.issuer_branch);

 section('RÉFÉRENCE ET STATUT DU DOSSIER');
 field('Référence LC',row.reference);
 field('Statut interne',row.status);
 field('Date de création',row.created_at);
 field('Date de mise à jour',row.updated_at);

 section('DONNEUR D’ORDRE ET BÉNÉFICIAIRE');
 field('Donneur d’ordre',row.applicant_name);
 field('Banque du donneur d’ordre',row.applicant_bank);
 field('Bénéficiaire',row.beneficiary_name);
 field('Pays du bénéficiaire',row.beneficiary_country);
 field('Banque du bénéficiaire',row.beneficiary_bank);

 section('STRUCTURE DU CRÉDIT — RÉFÉRENCES MT700');
 field('Nature du crédit — 40A',row.credit_type);
 field('Règles applicables — 40E',row.applicable_rules);
 field('Banque notificatrice',row.advising_bank);
 field('BIC banque notificatrice',row.advising_bank_bic);
 field('Banque confirmante',row.confirming_bank);
 field('BIC banque confirmante',row.confirming_bank_bic);
 field('Banque désignée — 41A',row.nominated_bank);
 field('BIC banque désignée',row.nominated_bank_bic);
 field('Crédit disponible par',row.available_by);
 field('Traites tirées sur — 42C / 42P',row.drafts_at);
 field('Expéditions partielles — 43P',row.partial_shipments);
 field('Transbordement — 43T',row.transshipment);

 section('TRANSPORT ET EXPÉDITION');
 field('Lieu de prise en charge — 44A',row.place_of_receipt);
 field('Port de chargement — 44E',row.port_of_loading);
 field('Port de déchargement — 44F',row.port_of_discharge);
 field('Destination finale — 44B',row.final_destination);
 field('Date limite d’expédition — 44C',row.latest_shipment_date);
 field('Incoterms',row.incoterms);
 field('Délai de présentation — 48',row.presentation_period_days);
 field('Instructions de confirmation — 49',row.confirmation_instructions);
 field('Frais bancaires — 71B',row.bank_charges);
 field('Tolérance du montant — 39A',row.amount_tolerance);
 field('Chef du service des opérations étrangères',row.head_foreign);

 section('CONDITIONS INDICATIVES');
 field('Montant',Number(row.amount).toLocaleString('fr-FR',{
  minimumFractionDigits:2,maximumFractionDigits:2
 })+' '+row.currency);
 field('Date du dossier',row.issue_date);
 field('Date d’expiration prévue',row.expiry_date);
 field('Lieu de présentation',row.presentation_place);
 field('Marchandises / prestations',row.goods_description);
 field('Documents requis',row.required_documents);
 field('Conditions particulières',row.terms_conditions);

 if(doc.y>610) doc.addPage();
 doc.moveDown();
 doc.fillColor('#b42318').fontSize(11)
  .text('',{align:'center'});
 doc.moveDown(0.4);
 doc.fillColor('#333').fontSize(9)
  .text('Les informations présentées reproduisent les données déclarées dans ce dossier. Leur présence ne vaut ni confirmation d’émission ni engagement financier de la banque désignée.',{align:'justify'});
 doc.moveDown(0.7);

 const qrY=doc.y;
 doc.image(qrBuffer,doc.page.width/2-48,qrY,{width:96,height:96});
 doc.y=qrY+101;
 doc.fillColor('#243b53').fontSize(9)
  .text('VÉRIFICATION PUBLIQUE DU DOSSIER',{align:'center'});
 doc.moveDown(0.2);
 doc.fillColor('#2457a6').fontSize(8)
  .text(verificationUrl,{align:'center',link:verificationUrl});
 doc.moveDown(0.4);
 doc.fillColor('#243b53').fontSize(9)
  .text(String(row.issuer_bank || ''),{align:'center'});

 doc.end();
 return finished;
}

app.delete('/api/admin/documentary-credits/:id',adminAuth,(req,res)=>{
 try {
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1)
   return res.status(400).json({error:'INVALID_ID'});

  const removeCredit=db.transaction((creditId)=>{
   const row=db.prepare(
    'SELECT id FROM documentary_credits WHERE id=?'
   ).get(creditId);

   if(!row)return false;

   db.prepare(
    'DELETE FROM documentary_credit_history WHERE credit_id=?'
   ).run(creditId);

   db.prepare(
    'DELETE FROM documentary_credits WHERE id=?'
   ).run(creditId);

   return true;
  });

  if(!removeCredit(id))
   return res.status(404).json({error:'LC_NOT_FOUND'});

  return res.json({ok:true,deleted:true});
 } catch(error) {
  console.error('[LC DELETE]',error);
  return res.status(500).json({error:'LC_DELETE_FAILED'});
 }
});

app.get('/api/admin/documentary-credits/:id/pdf',adminAuth,async(req,res)=>{
 try {
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<1)
   return res.status(400).json({error:'INVALID_ID'});

  const row=db.prepare(
   'SELECT * FROM documentary_credits WHERE id=?'
  ).get(id);

  if(!row)return res.status(404).json({error:'LC_NOT_FOUND'});

  if(!row.verification_token){
   const token=crypto.randomBytes(24).toString('hex');
   db.prepare(
    'UPDATE documentary_credits SET verification_token=? WHERE id=?'
   ).run(token,id);
   row.verification_token=token;
  }

  const pdf=await generateDocumentaryCreditPdf(row);
  if(res.destroyed)return;

  res.setHeader('Content-Type','application/pdf');
  res.setHeader(
   'Content-Disposition',
   `attachment; filename="Dossier-LC-${row.reference}-SPECIMEN.pdf"`
  );
  res.setHeader('Cache-Control','no-store');
  return res.send(pdf);
 } catch(error) {
  console.error('[LC PDF]',error);
  if(!res.headersSent)
   return res.status(500).json({error:'LC_PDF_FAILED'});
 }
});

app.get('/verification-lc/:token',(req,res)=>{
 try {
  const token=String(req.params.token||'');
  if(!/^[a-f0-9]{48}$/i.test(token))
   return res.status(404).send('Dossier introuvable.');

  const row=db.prepare(`
   SELECT reference,issuer_bank,applicant_name,beneficiary_name,
    beneficiary_bank,amount,currency,status,created_at,updated_at
   FROM documentary_credits
   WHERE verification_token=?
  `).get(token);

  if(!row)return res.status(404).send('Dossier introuvable.');

  const e=RemittanceEscape;
  const amount=Number(row.amount).toLocaleString('fr-FR',{
   minimumFractionDigits:2,maximumFractionDigits:2
  });

  res.setHeader('Cache-Control','no-store');
  res.type('html').send(`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vérification dossier LC — BID</title>
</head>
<body style="font-family:Arial,sans-serif;max-width:760px;margin:35px auto;padding:20px;color:#243b53">
<div style="padding:16px;border:2px solid #187044;border-radius:10px;background:#eaf7ef;color:#187044;text-align:center;font-weight:bold;font-size:20px">
 CONFIRMÉ
</div>
<h1>Vérification du dossier LC</h1>
<p style="color:#187044;font-weight:bold">Enregistrement retrouvé dans le registre.</p>
<p><b>Référence :</b> ${e(row.reference)}</p>
<p><b>Banque émettrice déclarée :</b> ${e(row.issuer_bank)}</p>
<p><b>Donneur d’ordre :</b> ${e(row.applicant_name)}</p>
<p><b>Bénéficiaire :</b> ${e(row.beneficiary_name)}</p>
<p><b>Banque du bénéficiaire :</b> ${e(row.beneficiary_bank || "Non renseignée")}</p>
<p><b>Montant indicatif :</b> ${e(amount)} ${e(row.currency)}</p>
<p><b>Statut de vérification :</b> <strong style="color:#187044">CONFIRMÉ</strong></p>
<p><b>Statut interne du dossier :</b> ${e(row.status)}</p>
<p><b>Création :</b> ${e(row.created_at)}</p>
<p><b>Dernière mise à jour :</b> ${e(row.updated_at)}</p>
<hr>
<p style="color:#b42318;font-weight:bold">
Cette vérification confirme uniquement l’existence de cet enregistrement dans le registre et son statut interne. Elle ne constitue pas une confirmation d’émission par la banque désignée, ne représente pas une lettre de crédit bancaire émise et ne crée aucun engagement financier.
</p>
</body></html>`);
 } catch(error) {
  console.error('[LC PUBLIC VERIFY]',error);
  return res.status(500).send('Erreur de vérification.');
 }
});

/* FIN BID_LC_PDF_AND_PUBLIC_VERIFICATION_V1 */

/* FIN BID_DOCUMENTARY_CREDIT_MODULE_V1 */

app.get('/api/remittances/:token',(req,res)=>{
 const row=db.prepare(`
  SELECT reference,sender_name,sender_country,recipient_name,recipient_country,
   amount_cents,currency,agency_name,agency_address,condition_text,
   condition_date,status,created_at,updated_at
  FROM remittance WHERE tracking_token=?
 `).get(String(req.params.token));
 if(!row)return res.status(404).json({error:'NOT_FOUND'});
 const history=db.prepare(`
  SELECT event_type,description,event_date FROM remittance_history
  WHERE remittance_id=(SELECT id FROM remittance WHERE tracking_token=?)
  ORDER BY event_date DESC,id DESC
 `).all(String(req.params.token));
 res.json({ok:true,row,history,
  notice:'uniquement. transfert  effectué.'});
});

app.get('/transfert/:token',(req,res)=>{
 const row=db.prepare(`
  SELECT reference,sender_name,sender_country,recipient_name,recipient_country,
   amount_cents,currency,condition_text,condition_date,status,created_at
  FROM remittance WHERE tracking_token=?
 `).get(String(req.params.token));
 if(!row)return res.status(404).send('introuvable.');
 const history=db.prepare(`
  SELECT description,event_date FROM remittance_history
  WHERE remittance_id=(SELECT id FROM remittance WHERE tracking_token=?)
  ORDER BY event_date DESC,id DESC
 `).all(String(req.params.token));
 const e=RemittanceEscape;
 const items=history.map(x=>`<li><strong>${e(x.event_date)}</strong><br>${e(x.description)}</li>`).join('');
 res.type('html').send(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Suivi</title><body style="font-family:Arial,sans-serif;max-width:760px;margin:35px auto;padding:20px;color:#243b53"><header style="padding:18px;background:#fff1f0;border:2px solid #b42318;border-radius:12px;color:#b42318;font-weight:bold;text-align:center"> VALEUR DE TRANSFERT WESTERN UNION</header><h1>Suivi</h1><p><b>Référence :</b> ${e(row.reference)}</p><p><b>Statut :</b> ${e(row.status)}</p><p><b>Expéditeur :</b> ${e(row.sender_name)} — ${e(row.sender_country)}</p><p><b>Bénéficiaire :</b> ${e(row.recipient_name)} — ${e(row.recipient_country)}</p><p><b>Montant indicatif :</b> ${(row.amount_cents/100).toFixed(2)} ${e(row.currency)}</p><p><b>Condition :</b> ${e(row.condition_text||'Aucune')}</p><p><b>Date de condition :</b> ${e(row.condition_date||'Non définie')}</p><h2>Historique</h2><ol>${items||'<li>Aucun événement.</li>'}</ol><p style="margin-top:30px;color:#b42318;font-weight:bold">Page. Aucun fonds n’a été envoyé, reçu ou mis à disposition. Service affilié à Western Union.</p></body></html>`);
});

app.get('*',(req,res)=>{
  res.sendFile(path.join(__dirname,'index.html'));
});

const port=process.env.PORT||3000;

app.listen(port,()=>{
  console.log(`Banque Islamique de Développement listening on port ${port}`);
});
