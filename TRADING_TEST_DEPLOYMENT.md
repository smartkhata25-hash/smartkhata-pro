# Smart Khata Trading کا الگ ٹیسٹ ماحول

یہ ترتیب الگ host پر online Trading اور محدود Windows offline UAT کے لیے ہے۔ Windows accounting replica اور provisional posting کی اجازت اسی test host کے authenticated loopback replica اور واضح synthetic cohort تک محدود ہے۔

## الگ ماحول کی ترتیب

| جزو | مطلوبہ ترتیب |
| --- | --- |
| فرنٹ اینڈ | اپنی HTTPS test origin پر standard `npm run build` کا output دیں۔ SPA navigation پر `index.html` fallback رکھیں۔ `/static/*` اور `/service-worker.js` کی درخواستوں کو اصل فائل یا 404 دیں۔ HTML کے CSP میں scripts اپنے origin، API connections test origins اور attachments مجاز test storage تک محدود کریں اور `unsafe-eval` بند رکھیں۔ HTTPS صفحے پر console، application routes اور assets چیک کریں۔ پہلے سے cache ہوئے shell کی شناخت build hash سے کریں۔ |
| بیک اینڈ | الگ API origin اور TLS endpoint کے پیچھے `backend` سے `npm start` چلائیں۔ مقامی reverse proxy کے ساتھ `HOST=127.0.0.1` رکھیں۔ الگ container network درکار ہو تو container کے اندر `0.0.0.0` اور private port استعمال کریں۔ probe کے لیے `GET /healthz` کا 200 درکار ہے۔ `SMARTKHATA_CORS_ORIGINS` میں صرف اپنے test web اور مطلوبہ Windows `app://smart-khata` origins رکھیں۔ |
| MongoDB | الگ credentials، access policy اور صرف مصنوعی test businesses والا replica set یا transaction-supporting cluster۔ کم از کم دو model writes والی majority transaction کے commit اور abort کی جانچ کریں۔ Weaving Sizing کی مالی منسوخی بھی replica transactions پر چلتی ہے۔ production ڈیٹابیس، backup یا replica reuse نہ کریں۔ |
| Cloud file storage | الگ test bucket، صرف اسی bucket تک محدود credentials، test attachment origin اور مخصوص Windows اور web origins کی policy۔ `R2_PUBLIC_URL` اور ضرورت کے مطابق `REACT_APP_R2_PUBLIC_URL` استعمال کریں۔ test attachment upload، download، delete اور backup restore آزمائیں۔ |
| Secrets اور email | host کے secret store میں الگ `MONGO_URI`، `JWT_SECRET`، `R2_ACCESS_KEY`، `R2_SECRET_KEY` اور email sandbox کا `RESEND_API_KEY` دیں۔ ای میل صرف مجاز test addresses پر آزمائیں۔ تمام `REACT_APP_*` values browser bundle میں عوامی ہوتی ہیں۔ |
| Backup اور صفائی | Backend روزانہ 2 بجے پاکستان کے وقت backup schedule اور staged purchase attachment cleanup شروع کرتا ہے۔ ابتدائی UAT میں بیک اینڈ کا ایک process رکھیں، worker logs اور test bucket چیک کریں، اور graceful stop پر workers کے رکنے کی تصدیق کریں۔ |
| Test accounts | الگ، مجاز طریقے سے synthetic System Admin بنائیں، جس کا `role=admin` اور `accountRole=owner` ہو۔ UI سے ایک غیر Admin test business اور محدود permissions والا test staff account بنائیں۔ ہر business کے اپنے test accounts اور data ہوں۔ |
| Windows | اسی مرحلے کی frontend build کو test API URL کے ساتھ package کریں۔ Windows offline read کے لیے الگ `SMARTKHATA_OFFLINE_READ_API` اور matching public `SMARTKHATA_OFFLINE_READ_PUBLIC_KEY` کی ضرورت ہے۔ device test کے لیے اسی configuration کا دستخط شدہ x64 NSIS installer چاہیے۔ منظور شدہ HTTPS installer شائع ہونے پر `SMARTKHATA_WINDOWS_SETUP_URL` اس کا رابطہ فراہم کرتا ہے۔ |
| Offline flags | default templates میں offline flags خالی ہیں۔ الگ host کے لیے نیچے دی گئی loopback configuration، synthetic cohort اور الگ signing keys استعمال کریں۔ private key صرف API پر رکھیں۔ |
| Sync | منتخب Windows owner کو signed baseline اور incremental updates ملتے ہیں۔ `/api/offline-read/trading-provisional` منتخب device کے Sale اور Purchase commands کا signed manifest، authoritative final numbers اور reconciliation receipts سنبھالتا ہے۔ |
| Updates | signed NSIS installer اور release metadata کے لیے الگ HTTPS release origin، ایک مجاز signing publisher اور approved certificate pins متعین کریں۔ test channel کی metadata اور artifacts الگ رکھیں۔ خودکار download/install managed review اور محفوظ upgrade test پاس ہونے کے بعد فعال ہو سکتا ہے۔ |

Backend اور frontend کے لیے اسی repository میں `backend/.env.test-host.example` اور `frontend/.env.test-host.example` ہیں۔ اپنے hosting controls میں placeholders بدلیں۔ build یا archive میں راز شامل ہونے پر artifact الگ کر دیں اور اسے چلانے یا تقسیم کرنے سے پہلے درست build بنائیں۔

## Test database indexes

- مقامی incremental accounting replica کے لیے `TradingAccountingReplicaChange` پر unique `tenantId + fence` اور `expiresAt` پر TTL index درکار ہیں۔ isolated fixture میں انہیں baseline بنانے سے پہلے بنائیں۔ موجودہ صلاحیت واضح loopback cohort کے لیے ہے۔

- `Counter` میں `{ type: 1, userId: 1 }` unique اور Sale `Invoice` میں `{ createdBy: 1, billNo: 1 }` unique دیکھیں۔ `PurchaseInvoice` کا `purchase_create_request_unique` partial unique index بھی چیک کریں۔ Pay Bill اور Receive Payment models کے tenant اور date/number indexes اور Transactional Counters دونوں دیکھیں۔
- Writer release کی جانچ کے لیے `backend/models/FinancialAuthority.js` اور `backend/models/FinancialSync.js` میں درج indexes isolated database پر موجود ہوں۔ ان models کی auto-creation بند ہے۔ reviewed provisioning میں Authority، DocumentSeries، NumberAllocation اور AuthorityEvent کی _id اور compound keys، inbox کی tenant/epoch/sequence uniqueness، change کی tenant/sequence uniqueness، consumed number کی tenant/series/number uniqueness، drain seal کی tenant/epoch uniqueness اور bootstrap کی TTL verify کریں۔
- app startup پر index creation اور migration کو production rollout کا متبادل نہ سمجھیں۔ پہلے isolated data پر index errors، duplicates اور partial predicates معلوم کریں۔ UAT کے لیے duplicate تاریخ کو overwrite یا renumber نہ کریں۔

## مالک سے درکار معلومات

- الگ host/project، web اور API test domain names، TLS اور deployment access۔
- الگ Mongo replica اور storage project/bucket، test email sandbox اور secret store تک مجاز access۔ secrets گفتگو یا repository میں دینے کی ضرورت نہیں۔
- test administrator، test business اور محدود staff کے مجاز addresses۔ synthetic dataset، opening balances اور counters جنہیں مالک اور accountant دونوں جانتے ہوں۔
- x64 Windows computer، دستخط فراہم کرنے کا اختیار، printer اور مطلوبہ Android/iPhone devices۔ staging rollout کی اجازت الگ سے دیں۔

## مالک کی UAT چیک لسٹ

1. الگ test address پر Super Admin سے داخل ہوں۔ **Users & businesses** میں test کاروبار منتخب کریں یا **Offline packages** کھولیں۔ **Enable Offline** یا **Manage Offline Package** میں Read، Windows Write اور میعاد مقرر کریں۔ package save کے بعد history اور دوسری بار کھول کر values دیکھیں۔ expired package، دوسرے business اور staff کی رسائی الگ چیک کریں۔
2. Windows پر مجاز owner کے Dashboard سے **Install Offline Setup** کھولیں اور signed installer کی Windows consent پوری کریں۔ native app میں **Device & Offline Management** سے computer register اور approve کر کے preferred منتخب کریں۔ دوسرے مجاز online computer پر معمول کی Trading رسائی چیک کریں۔
3. Windows Dashboard میں **Prepare Offline** دبائیں۔ پہلے signed accounting data، encrypted storage، مقامی backup اور آخری اپ ڈیٹ دیکھیں۔ دوسرے computer پر Sale کریں۔ منتخب computer پر related stock، balance اور counter کی خودکار تبدیلی دیکھیں۔ مقامی provisional grant کی تصدیق کے بعد **Offline Ready** آنا چاہیے۔ کسی check کی ناکامی پر status محفوظ کریں۔
4. انٹرنیٹ الگ کریں، **Start Offline Mode** دبائیں اور test Sale اور Purchase محفوظ کریں۔ app دوبارہ کھول کر pending entries، stock اور journals دیکھیں۔ PDF اور physical printer copy پر pending synchronization کا نشان چیک کریں۔ اسی دوران دوسرے computer سے اسی Sale نمبر پر ایک مختلف online invoice بنائیں۔
5. Receive Payment، Pay Bill، transfers، cash اور bank expenses، واپسی اور settlement allocation آزمائیں۔ ہر تبدیلی کے بعد cash، bank، outstanding اور item stock کا فرق لکھیں۔ discounted/zero-net policy fixture کو accountant کی منظوری کے مطابق آزمائیں۔
6. انٹرنیٹ بحال کریں۔ پہلے server barrier کی تصدیق، پھر خودکار sync دیکھیں۔ جان بوجھ کر connection یا app ایک بار بند کریں۔ دگنی Sale، Payment یا journal پیدا ہوئے بغیر sync جاری ہونا چاہیے۔ online invoice اپنا نمبر برقرار رکھے، offline invoice کو final نمبر اور تبدیلی کا نوٹس ملے۔ پرانا provisional حوالہ اور نئی PDF چیک کریں۔
7. outbox خالی اور reconciliation پاس ہو تو online authority restore کریں۔ اگلی Sale اور Purchase سے number continuity چیک کریں۔ ابتدا اور آخر کے account balances، journals، stock اور outstanding online اور Windows میں ملائیں۔ دوسرے مجاز computer سے دوبارہ entry کریں۔
8. محفوظ encrypted backup صرف الگ test data directory پر recover کریں۔ پرانا test backup کسی فعال writer پر overwrite نہ کریں۔ owner اور accountant recovered documents، stock، balances اور pending commands کو ملائیں۔ دوسرے Windows profile کے ساتھ recovery کی expected policy چیک کریں۔
9. Android اور iPhone پر صرف منظور شدہ reports read-only کھولیں۔ connection بند کر کے cached access، expiry، logout اور مجاز browser storage behavior چیک کریں۔ write actions unavailable ہوں۔ اصل printer، Windows user profile اور mobile OS کے نتائج UAT میں درج کریں۔

عام remote MongoDB والے hosted setup میں offline pilot فعال نہیں ہوتا۔ اصل Windows app میں ابتدائی اختیار، final acceptance اور reconciliation کی جانچ UAT میں درج کریں۔

## Windows accounting refresh اور منظوری

- منتخب Windows installation کو ابتدائی تیاری میں signed pages ملتے ہیں۔ پھر cursor کے ذریعے Sale، Purchase، Receive Payment اور Pay Bill کی درج شدہ تبدیلیاں batch میں پہنچتی ہیں۔ بنیادی accounting تاریخ اور balances encrypted SQLite میں رہتے ہیں۔ خاموش مدت میں server منتخب device کی اجازت اور revision چیک کرتا ہے۔ ایسی مشترکہ یا legacy تبدیلی جس کی تفصیل journal میں دستیاب نہ ہو، یا سات دن پرانا cursor، محفوظ نئے baseline کا سبب بنتا ہے۔
- معمول کے Dashboard میں مقامی encrypted data تیاری، خودکار refresh اور verification ASAR کی جانچ جہاں سے شروع ہوتی ہے وہی جگہ استعمال کریں۔ unsigned ASAR اور اس کا ساتھ والا native sidecar صرف مقامی جانچ کے لیے ہیں۔ مالک approved Windows code-signing access، x64 test machine، اصل printer اور Android/iPhone مہیا کرے۔ الگ staging rollout کی اجازت اور HTTPS installer publication بعد میں درکار ہیں۔

## الگ host پر محدود offline UAT

1. الگ Windows/Linux VM یا dedicated private host پر API اور MongoDB کو ایک ہی loopback network پر رکھیں۔ MongoDB کا ایک الگ authenticated replica بنائیں، جس کا نام `smartkhataOfflineUat` اور database `smartkhata_authority_test` ہو۔ MongoDB کا port public نہ کریں۔ MongoDB member کا advertised address بھی `127.0.0.1:<port>` ہو۔
2. الگ test database user بنائیں۔ اس کی authentication database `smartkhata_authority_test` ہو۔ `MONGO_URI` secret کو `mongodb://<user>:<password>@127.0.0.1:<port>/smartkhata_authority_test?directConnection=true&replicaSet=smartkhataOfflineUat&authSource=smartkhata_authority_test` کی شکل میں دیں۔ اصل credentials صرف test secret store میں رکھیں۔ API کے لیے `HOST=127.0.0.1` اور `SMARTKHATA_OFFLINE_HOST_MODE=isolated-loopback` استعمال کریں۔ Startup database کی اصل replica identity بھی جانچتا ہے۔
3. HTTPS frontend origin کو `SMARTKHATA_OFFLINE_TEST_WEB_ORIGIN` میں اصل origin کے طور پر درج کریں۔ `SMARTKHATA_CORS_ORIGINS` میں یہی origin اور `app://smart-khata` رکھیں۔ HTTPS reverse proxy سے API دیں۔ Windows runtime کا `SMARTKHATA_OFFLINE_READ_API` اسی test API origin پر اور client verification key صرف test signing key کے ساتھ رکھیں۔
4. صرف الگ بنائے گئے synthetic business IDs کو `SMARTKHATA_OFFLINE_READ_TENANTS` اور `SMARTKHATA_TRADING_OFFLINE_TENANTS` میں شامل کریں۔ Provisional writer کی اجازت محدود کرنے کے لیے انہی میں سے متعلقہ IDs `SMARTKHATA_TRADING_PROVISIONAL_TENANTS` میں دیں۔ عام host پر یہ flags خالی رہیں۔ کسی production user، replica یا backup کو reuse نہ کریں۔
5. Finance models کے documented indexes کے ساتھ `TradingProvisionalReceipt` کا tenant/batch index اور canonical invoice/counter indexes الگ test database پر provision کریں۔ Super Admin سے paid package بنائیں، منتخب Windows device approve کریں اور normal Dashboard سے Prepare Offline چلائیں۔
6. Internet بند کر کے Offline Ready سے Manual Start چلائیں۔ Sale اور Purchase محفوظ کریں اور عبوری نمبر کے ساتھ PDF نکالیں۔ دوسرے online device سے Sale جاری کریں۔ reconnect پر خودکار sync، دونوں final numbers، signed reconciliation اور Online Restore چیک کریں۔ دوسرے device کی پہلی Sale کو number، ID، journal اور stock پر اصل ریکارڈ سے ملائیں۔ Windows کے physical printer اور signed installer کی acceptance الگ درج کریں۔

یہ configuration موجودہ loopback اور synthetic database guard برقرار رکھتی ہے۔ API کو ایسی hosting پر منتقل کرنے کے لیے جہاں MongoDB الگ network پر چلتا ہو، اس مخصوص topology کی دوبارہ منظوری اور جانچ درکار ہوگی۔
