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

ใน Development เบราว์เซอร์เรียก `/api` ผ่าน Vite Proxy ไปยัง Express ส่วน Production ให้ Express เสิร์ฟทั้ง REST API และ React SPA จากพอร์ตเดียวกัน เมื่อเชื่อม AWS ในขั้นถัดไป Express จะอ่าน Analytics JSON จาก S3, ลงนาม URL สำหรับอัปโหลด Excel เข้า S3 โดยตรง และอ่านสถานะการประมวลผลจาก Step Functions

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
| `S3_INCOMING_PREFIX`, `S3_ANALYSIS_PREFIX` | Prefix สำหรับไฟล์อัปโหลดและ Analytics JSON ให้ตรวจสอบค่าจริงกับทีม Pipeline ค่า `incoming/` และ `analysis/` เป็นตัวอย่าง |
| `STATE_MACHINE_ARN` | ARN ของ Step Functions state machine จริง |
| `PRESIGNED_URL_EXPIRATION` | อายุ URL เป็นวินาที ค่าเริ่มต้น 300 ช่วงที่รับ 1–604800 วินาที อายุของ temporary credentials อาจทำให้ URL หมดอายุเร็วกว่านั้น |
| `AWS_PROFILE` | ชื่อ profile ที่ตั้งไว้ผ่าน AWS CLI |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | ทางเลือกสำหรับใช้ credentials จาก environment ให้กรอก key ทั้งคู่และ session token เมื่อใช้ temporary credentials |

ก่อนเชื่อม AWS ให้ตั้งค่า Region, bucket, prefixes และ state machine ตามระบบจริง Backend ใช้ [AWS SDK v3 default credential provider chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html) ตั้ง `AWS_PROFILE` และเว้น key/token ไว้เมื่อใช้ CLI profile หรือเว้น profile ไว้เมื่อใช้ชุด key/token หาก temporary credentials หมดอายุ ให้ต่ออายุ session หรือเปลี่ยนชุด credentials และเริ่ม Backend ใหม่หากแก้ `.env`

### Production Build

```bash
npm run build
npm start
```

เปิด http://localhost:3000 หรือตามค่า `PORT` Express เสิร์ฟ `frontend/dist` และรองรับการเปิด `/data-management` โดยตรง เส้นทาง API ที่ไม่มีอยู่จะตอบ JSON 404

### API และสถานะการพัฒนา

| Method | Endpoint | สถานะ |
|---|---|---|
| GET | `/api/health` | 200 ตรวจสอบ Express และแสดงสถานะใน Dashboard |
| GET | `/api/analytics/summary` | 501 รอเชื่อมข้อมูล KPI |
| GET | `/api/analytics/monthly` | 501 รอเชื่อมแนวโน้มรายเดือน |
| GET | `/api/analytics/stations` | 501 รอเชื่อมข้อมูลสถานี |
| GET | `/api/analytics/weather` | 501 รอเชื่อมข้อมูลสภาพอากาศ |
| GET | `/api/analytics/correlation` | 501 รอเชื่อมข้อมูลความสัมพันธ์ |
| GET | `/api/analytics/scatter` | 501 รอเชื่อมข้อมูลสำหรับ Scatter Plot |
| POST | `/api/upload-url` | 501 รอสร้าง S3 presigned URL |
| GET | `/api/pipeline/status/:batchId` | 501 รอติดตาม Step Functions execution |

หน้า Dashboard และ Data Management พร้อมใช้งานในฐานะโครงเว็บ งานขั้นถัดไปคือยืนยัน S3 object keys และ schema จริงก่อนเพิ่ม service ที่ใช้ `GetObject` และสร้างกราฟด้วย Recharts ยืนยันรูปแบบไฟล์, ขนาด, object key, bucket CORS และ trigger prefix ก่อนเพิ่มการเซ็น URL และอัปโหลด Excel จากเบราว์เซอร์ จากนั้นยืนยันวิธีจับคู่ `batchId` กับ execution ARN ก่อนสร้าง service อ่านสถานะ Step Functions

### ความปลอดภัยและการแก้ปัญหา

- เก็บ `.env` และ AWS credentials ไว้ฝั่ง Backend อย่า commit ไฟล์นี้ ใช้ IAM permissions เฉพาะที่ต้องใช้ เช่น `s3:GetObject` สำหรับ analysis objects, `s3:PutObject` สำหรับ incoming objects และ `states:DescribeExecution` สำหรับ execution ที่เกี่ยวข้อง รักษา S3 bucket ให้เป็น private
- เว็บแอปยังไม่มีระบบยืนยันตัวตนและกำหนดสิทธิ์ เพิ่มทั้งสองส่วนก่อนเปิดใช้งานจริง Express และ Vite รับการเชื่อมต่อจาก loopback ในการตั้งค่าปัจจุบัน
- หาก PowerShell บล็อก `npm.ps1` ให้ใช้ `npm.cmd` แทน `npm` ในคำสั่งข้างต้น หากติดตั้งไม่สำเร็จ ตรวจสอบ `node -v` ให้เป็น 24.x และตรวจสิทธิ์เข้าถึง npm Registry
- หากพอร์ตถูกใช้งาน ให้เปลี่ยน `PORT` หรือ `FRONTEND_PORT` ใน root `.env` แล้วรันใหม่ หาก Dashboard แสดง Backend unavailable ให้ตรวจ Health Check บนพอร์ต Express จากนั้นตรวจ URL เดียวกันผ่านพอร์ต Vite
- หาก Backend แจ้งว่า AWS setup ยังไม่ครบ ให้ตรวจชื่อค่าที่แจ้งใน console หากขึ้น 501 ข้อความนี้ระบุว่าเส้นทางยังอยู่ในขั้นเตรียมโครงสร้าง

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
