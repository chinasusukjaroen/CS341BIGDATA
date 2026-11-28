# CS341BIGDATA
# [PM2.5 Trend and Weather Analysis: วิเคราะห์แนวโน้ม PM2.5 และสภาพอากาศ]

## สมาชิกในกลุ่ม

| ลำดับ | ชื่อ–นามสกุล | รหัสนักศึกษา |
|---|---|---|
| 1 | กันต์ธร ยืนยงชัยวัฒน์ | 6709420019 |
| 2 | ชินะสุ สุขเจริญ |  6709616459 |
| 3 | ธนปภพ ศรีสวัสดิ์ | 6709616525 |
| 4 | อิทธิพล จับชิ้น | 6709616970 |

## ภาพรวมโครงงาน

ระบบประมวลผลข้อมูลฝุ่น **PM2.5** จาก Air4Thai ร่วมกับข้อมูลสภาพอากาศย้อนหลังที่เรียกผ่าน **Open-Meteo Historical Weather API** เพื่อศึกษาการเปลี่ยนแปลงของฝุ่นรายปี ความสัมพันธ์กับความเร็วลมและปริมาณฝน


## Web Application

เว็บ PM2.5 & Weather Analytics ใช้ React 19, Vite 7, Tailwind CSS 4, React Router, Axios, Lucide React และ Recharts ส่วน Backend ใช้ Express 5, dotenv และ AWS SDK v3 ทั้งสองส่วนใช้ JavaScript และจัดการ dependencies ผ่าน npm Workspaces โดยมี lockfile เดียวที่ root

ใน Development เบราว์เซอร์เรียก `/api` ผ่าน Vite Proxy ไปยัง Express ส่วน Production ให้ Express เสิร์ฟทั้ง REST API และ React SPA จากพอร์ตเดียวกัน Dashboard อ่านผลที่ `analysis_batch` ประมวลผลไว้ผ่าน S3 `GetObject` ที่ฝั่ง Express รายละเอียดการเผยแพร่และการแปลงฟิลด์อยู่ใน [Analytics Data Contract](docs/analytics-data-contract.md)

```text
.
├── frontend/
│   ├── src/                 # หน้าจอ, layout และ Axios API client
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
├── backend/
│   ├── src/
│   │   ├── config/          # Root .env และ AWS clients
│   │   ├── controllers/
│   │   ├── routes/
│   │   ├── services/        # S3 JSON, schema adapters และ cache
│   │   ├── middlewares/
│   │   ├── app.js
│   │   └── server.js
│   └── package.json
├── pm25_weather/            # AWS Data Pipeline เดิม
├── .env.example
├── .gitignore
├── .nvmrc
├── package.json
└── package-lock.json
```

### ติดตั้งและรัน Development

ต้องมี Git, [Node.js 24 LTS](https://nodejs.org/en/about/previous-releases) และ npm ที่มากับ Node.js หากใช้ nvm บน macOS/Linux ให้รัน `nvm install` และ `nvm use` จาก root เพื่อใช้รุ่นใน `.nvmrc`

**Windows PowerShell**

```powershell
git clone https://github.com/chinasusukjaroen/CS341BIGDATA.git pm25-weather-analytics
cd pm25-weather-analytics
npm ci
Copy-Item .env.example .env
npm run dev
```

**macOS / Linux**

```bash
git clone https://github.com/chinasusukjaroen/CS341BIGDATA.git pm25-weather-analytics
cd pm25-weather-analytics
npm ci
cp .env.example .env
npm run dev
```

`npm run dev` เปิด Vite และ Nodemon พร้อมกัน ใช้ `npm run dev:frontend` หรือ `npm run dev:backend` เมื่อต้องการรันทีละส่วน

| รายการ | URL เริ่มต้น |
|---|---|
| Frontend | http://localhost:5173 |
| Backend | http://localhost:3000 |
| Health Check | http://localhost:3000/api/health |
| Health Check ผ่าน Vite Proxy | http://localhost:5173/api/health |

### ตั้งค่า Environment และ AWS Credentials

เว็บแอปใช้ `.env` ที่ root ของ repository เท่านั้น Backend โหลดตามตำแหน่งไฟล์โปรเจกต์ ค่าที่ตั้งใน shell มีลำดับสูงกว่าไฟล์ หลังเปลี่ยนค่าให้เริ่มเซิร์ฟเวอร์ใหม่ Health Check และหน้าเว็บใช้งานได้โดยเว้น AWS credentials และ resource identifiers ไว้

| ตัวแปร | การตั้งค่า |
|---|---|
| `NODE_ENV` | ค่าเริ่มต้น `development` ส่วน `npm start` ใช้ `production` |
| `PORT`, `FRONTEND_PORT` | พอร์ต Express และ Vite ค่าเริ่มต้น 3000 และ 5173 |
| `AWS_REGION` | Region ของทรัพยากรจริง ค่า `us-east-1` ใน template เป็นตัวอย่าง |
| `S3_BUCKET_NAME` | ชื่อ bucket จริง |
| `S3_INCOMING_PREFIX`, `S3_ANALYSIS_PREFIX` | Upload ใช้ `incoming/pm25/` และรองรับค่าเดิม `incoming/` ส่วน Analytics ใช้ `analytics/` หากใช้ค่าเริ่มต้นของ publisher |
| `ANALYTICS_CACHE_TTL_SECONDS` | อายุ cache ฝั่ง Express ค่าเริ่มต้น 30 วินาที ช่วง 0–3600 ใช้ 0 เพื่อปิดการเก็บข้าม request |
| `STATE_MACHINE_ARN` | ARN ของ Step Functions state machine จริง |
| `PRESIGNED_URL_EXPIRATION` | อายุ URL เป็นวินาที ค่าเริ่มต้น 300 สำหรับ Upload ใช้สูงสุด 900 วินาที และอาจสั้นลงตามอายุ temporary credentials |
| `MAX_UPLOAD_SIZE_MB` | ขนาดไฟล์ที่ UI และ API ยอมรับ ค่าเริ่มต้น 10 MiB รับจำนวนเต็ม 1–50 MiB |
| `DATASET_DOWNLOAD_TIMEOUT_MS` | เวลารวมสำหรับอ่าน Air4Thai ค่าเริ่มต้น 20,000 ms รับ 1,000–60,000 ms |
| `MAX_DATASET_DOWNLOAD_SIZE_MB` | ขนาด download จริงต่อไฟล์ ค่าเริ่มต้น 5 MiB รับ 1–20 MiB |
| `PIPELINE_INGESTION_READY` | ค่าเริ่มต้น `false` เปิดเป็น `true` หลัง deploy และยืนยัน Pipeline ที่เทียบ SHA-256 และป้องกันการสูญเสีย coverage |
| `AWS_PROFILE` | ชื่อ profile ที่ตั้งไว้ผ่าน AWS CLI |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | ทางเลือกสำหรับใช้ credentials จาก environment ให้กรอก key ทั้งคู่และ session token เมื่อใช้ temporary credentials |

สำหรับ Analytics ให้ตั้ง `AWS_REGION`, `S3_BUCKET_NAME` และ `S3_ANALYSIS_PREFIX` ให้ตรงจุดเผยแพร่จริง หาก `.env` ที่มีอยู่ใช้ `analysis/` ให้ตรวจ Prefix ใน AWS และแก้เป็น `analytics/` หากระบบใช้ค่าเริ่มต้นของ publisher Backend ใช้ [AWS SDK v3 default credential provider chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html) ตั้ง `AWS_PROFILE` และเว้น key/token ไว้เมื่อใช้ CLI profile หรือเว้น profile ไว้เมื่อใช้ชุด key/token หาก temporary credentials หมดอายุ ให้ต่ออายุ session หรือเปลี่ยนชุด credentials และเริ่ม Backend ใหม่หากแก้ `.env`

### Production Build

```bash
npm run build
npm start
```

เปิด http://localhost:3000 หรือตามค่า `PORT` Express เสิร์ฟ `frontend/dist` และรองรับการเปิด `/data-management` โดยตรง เส้นทาง API ที่ไม่มีอยู่จะตอบ JSON 404

### API และสถานะการพัฒนา

| Method | Endpoint | สถานะ |
|---|---|---|
| GET | `/api/health` | ตรวจสอบ Express |
| GET | `/api/analytics/summary` | KPI รวมทุกปี ช่วงวันที่ และจำนวนค่าที่ใช้คำนวณ |
| GET | `/api/analytics/yearly` | แนวโน้ม PM2.5 รายเดือนตลอดช่วงข้อมูล |
| GET | `/api/analytics/monthly?year=YYYY` | แนวโน้มรายเดือนของปีที่เลือก เริ่มที่ปีล่าสุดที่มี PM2.5 |
| GET | `/api/analytics/stations?year=YYYY` | ค่า PM2.5 แยก station ID ของปีที่เลือก เริ่มที่ปีล่าสุดที่มีข้อมูลสถานี |
| GET | `/api/analytics/weather` | ค่าเฉลี่ยรายเดือนของ PM2.5 และตัวแปรสภาพอากาศ |
| GET | `/api/analytics/correlation` | Pearson r และจำนวนคู่ข้อมูลระดับ station-day |
| GET | `/api/analytics/scatter?variable=temperature_2m_mean` | จุด PM2.5 และสภาพอากาศสำหรับตัวแปรที่เลือก |
| GET | `/api/analytics/metadata` | ปีที่เผยแพร่ ปีที่มีข้อมูล station IDs ที่พบ และตัวแปรที่รองรับ ใช้ `?refresh=1` เพื่อตรวจ manifest ใหม่ |
| GET | `/api/upload-config` | รูปแบบไฟล์ MIME types และขนาดสูงสุดที่เปิดเผยให้ UI |
| POST | `/api/upload-url` | ตรวจ metadata และออก presigned PUT URL สำหรับไฟล์ .xlsx |
| GET | `/api/import/sources` | รายการปี 2021–2026, URL และหลักฐาน coverage ล่าสุดที่บันทึกไว้ |
| POST | `/api/import` | รับ `{ "year": 2026 }` ดาวน์โหลดจาก Air4Thai และเก็บ raw file เมื่อผ่านเงื่อนไข |
| GET | `/api/pipeline/status/:ingestionId?objectKey=...` | ค้นหาและติดตาม execution ของไฟล์ที่นำเข้า |
| GET | `/api/pipeline/executions` | ประวัติ execution พร้อมตัวกรองและการแบ่งหน้า |
| GET | `/api/pipeline/executions/:executionId` | รายละเอียดและ timeline ของ execution |

Dashboard ประกอบด้วย KPI 6 รายการ กราฟเส้น PM2.5 แบบรวมทุกปีและแยกปี กราฟสถานี กราฟเปรียบเทียบตัวแปรสภาพอากาศ กราฟ Pearson และ scatter plot แต่ละส่วนมีสถานะโหลด ข้อมูลว่าง และปุ่มลองใหม่ ปุ่ม Refresh Data ตรวจ manifest ใหม่และคงตัวเลือกเดิมที่ยังมีอยู่

### นำเข้าไฟล์ PM2.5

เปิด Data Management แล้วใช้ **Automated Import** เพื่อให้ Express ดาวน์โหลดจาก Air4Thai ตามปีที่เลือก หรือสลับไป **Manual Upload** เพื่อเลือกไฟล์ `.xlsx` จากเครื่อง ทั้งสองทางเก็บ raw file ที่ `incoming/pm25/year=YYYY/<attempt UUID>__<ชื่อไฟล์เดิม>.xlsx` และใช้ EventBridge กับ Pipeline เดิม หลัง S3 ยืนยันการจัดเก็บ ใช้ **Pipeline Execution** เพื่อติดตามรายการล่าสุด หรือเปิด **Execution History** เพื่อดูรายการก่อนหน้า ตั้ง `STATE_MACHINE_ARN` เป็น ARN ของ Standard workflow ที่ EventBridge ใช้งาน ดู [คู่มือ Pipeline Monitoring](docs/pipeline-monitoring.md)

การส่งใหม่ได้คีย์ใหม่แม้เนื้อหาเหมือนไฟล์เดิม ส่วน retry ของคำขอเดิมใช้คีย์เดิมผ่าน `Idempotency-Key` เมื่อ S3 ยืนยันแล้วเว็บแสดงว่ารอ Pipeline เริ่มทำงาน `check_batch` เป็นผู้ตัดสินไฟล์ซ้ำ ส่วน Glue ตรวจว่าไฟล์ใหม่คง `station_id + date` ที่เผยแพร่ไว้ครบก่อนแทนที่ปีเดิม โค้ด validator ใหม่รองรับชีต `PM2.5` ของปี 2021–2023 และไฟล์ต้นทางปี 2026 ที่ตรวจมีข้อมูลถึง 30 มิถุนายน ดู [รายงาน Air4Thai](docs/air4thai-coverage.md) และ [คู่มือ deploy และตรวจ Data Ingestion](docs/data-ingestion.md)

สำหรับ Manual Upload ให้เปิดเว็บผ่าน `http://localhost:5173` หากใช้ Bucket ที่ตรวจ เพราะ CORS ปัจจุบันอนุญาต origin นี้ การตรวจ preflight สำหรับ checksum และ metadata headers ตอบ `200` ตัวอย่างกฎสำหรับ environment ใหม่อยู่ใน [CORS template](docs/ingestion-cors.json) ส่วน Automated Import ติดต่อ S3 จาก Express โดยตรง

```bash
node --test backend/test/analytics.test.js backend/test/upload.test.js backend/test/ingestion.test.js backend/test/pipeline.test.js
python -B -m unittest discover -s pm25_weather/test -p test_ingestion_pipeline.py
```

### ทดสอบ Analytics

```bash
node --test backend/test/analytics.test.js
curl http://localhost:3000/api/analytics/metadata
curl http://localhost:3000/api/analytics/summary
curl "http://localhost:3000/api/analytics/scatter?variable=temperature_2m_mean"
```

ชุดทดสอบใช้ fixture เฉพาะใน test process ตรวจการอ่านข้อมูลผ่าน S3 client, query validation, การจัดการข้อผิดพลาด และ cache เรียก URL หลังตั้งค่า AWS เพื่อตรวจไฟล์จริง และเลือกค่า `year` จาก metadata

### ความปลอดภัยและการแก้ปัญหา

- เก็บ `.env` และ AWS credentials ไว้ฝั่ง Backend อย่า commit ไฟล์นี้ Analytics ใช้ `s3:GetObject` เฉพาะ manifest และ JSON ภายใต้ Prefix ที่กำหนด การตรวจรายการไฟล์ต้องมี `s3:ListBucket` ที่จำกัดเงื่อนไข `s3:prefix` เพิ่ม `kms:Decrypt` เฉพาะ key ที่ใช้หากไฟล์เข้ารหัสด้วย SSE-KMS รักษา S3 bucket ให้เป็น private
- เว็บแอปยังไม่มีระบบยืนยันตัวตนและกำหนดสิทธิ์ เพิ่มทั้งสองส่วนก่อนเปิดใช้งานจริง Express และ Vite รับการเชื่อมต่อจาก loopback ในการตั้งค่าปัจจุบัน
- หาก PowerShell บล็อก `npm.ps1` ให้ใช้ `npm.cmd` แทน `npm` ในคำสั่งข้างต้น หากติดตั้งไม่สำเร็จ ตรวจสอบ `node -v` ให้เป็น 24.x และตรวจสิทธิ์เข้าถึง npm Registry
- หากพอร์ตถูกใช้งาน ให้เปลี่ยน `PORT` หรือ `FRONTEND_PORT` ใน root `.env` แล้วรันใหม่ หากหน้าเว็บเรียก API ไม่สำเร็จ ให้ตรวจ Health Check ทั้งบนพอร์ต Express และผ่าน Vite
- Analytics ตอบ `400` เมื่อ query ไม่ถูกต้อง, `404` เมื่อยังไม่มีข้อมูล, `409` เมื่อไฟล์อยู่คนละรอบเผยแพร่, `502` เมื่อ S3 ปฏิเสธสิทธิ์หรือไฟล์เสีย, `503` เมื่อ configuration หรือ credentials ใช้ไม่ได้ และ `504` เมื่ออ่าน S3 หมดเวลา Pipeline Monitoring แจ้งข้อผิดพลาดของการอ่าน AWS แยกจากผลของ execution

## วิธีติดตั้งและ Deploy AWS Data Pipeline

ส่วนนี้เป็นคู่มือของ Pipeline เดิม ใช้ `pm25_weather/` เป็นไดเรกทอรีของ Pipeline และใช้ `pm25_weather/.env.example` สำหรับค่าของสคริปต์ Pipeline

### 1. ดาวน์โหลด Repository ลง AWS (แนะนำให้รันบน AWS Cloudshell)

```bash
git clone <REPOSITORY_URL>
cd <REPOSITORY_FOLDER>
```

### 2. ตั้งค่า `.env` ที่ Root ของโปรเจกต์

อย่าลืม cp .env.example .env ก่อนทำการแก้ไข .env
```dotenv
AWS_REGION=us-east-1
S3_BUCKET=<YOUR_UNIQUE_S3_BUCKET_NAME>
GLUE_DATABASE=pm25_weather
ICEBERG_TABLE=pm25_weather_iceberg
IAM_ROLE=LabRole
GLUE_JOB=pm25-iceberg-full-year-publish
STATE_MACHINE_NAME=pm25-weather-pipeline
TRIGGER=both
```

`TRIGGER=both` เปิดการตั้งค่า EventBridge สำหรับ S3 และรองรับการทดลองเรียก State Machine ด้วยตนเองด้วย ส่วน `TRIGGER=manual` ไม่ตั้งค่า S3 EventBridge Trigger

### 4. ตรวจสอบโครงสร้างไฟล์

Deployment Script ที่พัฒนาสำหรับโปรเจกต์นี้คาดหวังไฟล์สำคัญ เช่น

```text
.
├── deploy.sh
├── .env
├── aws/
│   ├── lambdas/
│   │   ├── check_batch/app.py
│   │   ├── validate_batch/app.py
│   │   ├── fetch_weather/app.py
│   │   ├── validate_weather/app.py
│   │   ├── transform_batch/app.py
│   │   ├── verify_batch/app.py
│   │   ├── finalize_iceberg/app.py
│   │   ├── analysis_batch/app.py
│   │   └── quarantine_batch/app.py
│   └── glue/
├── sql/
└── test/
    └── common.sh
```

> โครงสร้างข้างต้นอ้างอิง Deployment Script ที่ใช้พัฒนา หาก Repository ปัจจุบันมีการย้ายไฟล์ ต้องปรับคำสั่งให้ตรงกับไฟล์จริง

### 5. Deploy

```bash
bash deploy.sh
```

รอให้ Deploy สำเร็จ จากนั้นตรวจสอบ Resources ที่สร้าง

## วิธีทดลองรัน (End-to-End)

### ใช้ Test Scripts

โปรเจกต์มีชุดสคริปต์ทดสอบใน `test/` และฟังก์ชันร่วมใน `test/common.sh` สำหรับดาวน์โหลดและอัปโหลดข้อมูล โดยให้ตรวจสอบชื่อไฟล์ใน Repository ก่อนรัน:

```bash
ls -la test/
```

จากนั้นเรียกสคริปต์ที่มีอยู่จริง เช่น:

```bash
bash test/<TEST_SCRIPT_NAME>.sh
```

Test Cases ที่วางแผนไว้ประกอบด้วยข้อมูลปี 2024/2026, ข้อมูลที่ดัดแปลง, การตรวจจับ Batch ซ้ำ และกรณีข้อมูลไม่ถูกต้อง

### วิธีตรวจสอบผลลัพธ์

```bash
# ดูข้อมูลที่อัปโหลด
aws s3 ls s3://<YOUR_UNIQUE_S3_BUCKET_NAME>/incoming/pm25/ --recursive

# ดูผลวิเคราะห์ (เมื่อ Pipeline ทำงานสำเร็จ)
aws s3 ls s3://<YOUR_UNIQUE_S3_BUCKET_NAME>/analytics/ --recursive

# ดูข้อมูล Quarantine
aws s3 ls s3://<YOUR_UNIQUE_S3_BUCKET_NAME>/quarantine/pm25/ --recursive

# ตรวจสอบ Glue Tables
aws glue get-tables --database-name pm25_weather --region us-east-1 \
  --query 'TableList[].Name' --output table
```

สามารถใช้ **Amazon Athena** Query ตาราง `pm25_weather.pm25_weather_iceberg` หลังจาก Glue Publish สำเร็จ โดยเลือก WorkGroup และ S3 Query Result Location ที่ตั้งค่าไว้

## แหล่งข้อมูล

- [Air4Thai](https://air4thai.pcd.go.th/)
- [Open-Meteo Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api)
