# TruthLens AI



**AI-assisted platform for analysing digital content and assessing its authenticity.**



TruthLens AI is a multi-modal analysis platform designed to help users examine text, images, audio, video and online sources. It combines AI-assisted analysis, forensic signals and supporting evidence to provide structured results for further review.



> **Important:** TruthLens AI provides analytical assistance, not definitive proof of authenticity. Results should be interpreted with human judgement and independent verification.



## Features



\- **Text Analysis** â€” Examine text for potentially AI-generated or suspicious linguistic patterns.

\- **Image Analysis** â€” Analyse images using available AI-detection and manipulation-analysis methods.

\- **Audio Analysis** â€” Support audio analysis and authenticity checks through configured detection components.

\- **Video Analysis** â€” Analyse video content using available frame-level and deepfake-detection components.

\- **Fact Checking** â€” Retrieve supporting information and references for claim verification.

\- **Evidence Explorer** â€” Review supporting evidence and analysis signals.

\- **Risk Assessment** â€” Combine available signals into structured analysis results.

\- **Reports and History** â€” Review previous analyses and generated reports.

\- **Authentication** â€” User authentication and application access controls.



Feature availability depends on configuration, model availability and external service credentials.



## Technology Stack



| Component | Technologies |

|---|---|

| Frontend | React 19, TypeScript, Vite 8 |

| Backend | Node.js, Express 4, TypeScript |

| AI integration | Google Gemini API |

| Database | PostgreSQL, Drizzle ORM |

| Authentication | Firebase |

| ML microservice | Python, FastAPI |

| Machine learning | PyTorch, Transformers, scikit-learn |

| Image and video processing | OpenCV, Pillow |

| Audio processing | TorchAudio, SoundFile |



## Architecture



```text

&#x20;                TruthLens AI

&#x20;                     |

&#x20;         React + TypeScript Frontend

&#x20;                     |

&#x20;             Express Backend

&#x20;                Port 3000

&#x20;                     |

&#x20;       +-------------+-------------+

&#x20;       |             |             |

&#x20;    Gemini API   PostgreSQL    External APIs

&#x20;                 + Drizzle      (Optional)

&#x20;                     |

&#x20;             Python ML Service

&#x20;                Port 8000

&#x20;                     |

&#x20;         PyTorch / Transformers

&#x20;         OpenCV / Audio Models

```



The Python ML service is a separate component. Its individual detectors require compatible model checkpoints or configured external providers.



## Prerequisites



\- Node.js compatible with Vite 8

\- npm

\- Python 3.11 recommended (for the optional ML service)

\- PostgreSQL database (when using database-backed functionality)

\- Gemini API key for Gemini-powered features



## Installation



### 1. Clone the repository



```bash

git clone https://github.com/raysoumyadip01-tech/TruthLens-AI.git

cd TruthLens-AI

```



### 2. Install Node.js dependencies



```bash

npm install

```



### 3. Configure environment variables



Create your local environment file:



**Windows PowerShell:**



```powershell

Copy-Item .env.example .env

```



Open `.env` and configure the required values.



At minimum, configure:



```env

GEMINI_API_KEY=your_gemini_api_key

GEMINI_TIMEOUT_MS=18000

```



Configure database credentials if your deployment uses PostgreSQL.



### 4. Configure PostgreSQL



The application supports either a PostgreSQL connection string:



```env

DATABASE_URL=postgresql://username:password@localhost:5432/truthlens

```



Or individual connection settings:



```env

SQL_HOST=localhost

SQL_USER=your_username

SQL_PASSWORD=your_password

SQL_DB_NAME=truthlens

```



Use only one connection configuration. The individual SQL settings take precedence when `SQL_HOST` is configured.



### 5. Start the application



```bash

npm run dev

```



Open:



```text

http://localhost:3000

```



The Express server integrates Vite middleware during development.



## Optional Python ML Service



TruthLens AI includes a separate Python-based machine learning service for model-backed analysis.



### 1. Create a virtual environment



```powershell

cd ml_service

python -m venv .venv

.venv\\Scripts\\Activate.ps1

```



### 2. Install dependencies



```powershell

pip install -r requirements.txt

```



### 3. Configure the ML service



```powershell

Copy-Item .env.example .env

```



Configure the model paths and service credentials as required.



### 4. Start FastAPI



From inside the `ml_service` directory:



```powershell

uvicorn app.main:app --host 0.0.0.0 --port 8000

```



### 5. Connect the Express backend



Configure the relevant variables in the main application's `.env` file:



```env

ALLOW_INTERNAL_ML_ENDPOINTS=true

ML_SERVICE_TOKEN=your_strong_random_secret



IMAGE_ML_ENDPOINT=http://127.0.0.1:8000/predict/image

IMAGE_MANIPULATION_ML_ENDPOINT=http://127.0.0.1:8000/predict/image-manipulation

AUDIO_ML_ENDPOINT=http://127.0.0.1:8000/predict/audio

VIDEO_ML_ENDPOINT=http://127.0.0.1:8000/predict/video

TEXT_ML_ENDPOINT=http://127.0.0.1:8000/predict/text

```



The ML service and Express backend must use matching service tokens.



**Note:** Model checkpoints are not automatically included just because the Python dependencies are installed. Configure compatible checkpoints before expecting model-backed inference. Refer to \[`ml_service/SETUP_AND_TRAINING.md`](ml_service/SETUP_AND_TRAINING.md) for model setup, training and evaluation instructions.



## Environment Configuration



The `.env.example` file documents the application's configurable integrations.



| Variable | Purpose |

|---|---|

| `GEMINI_API_KEY` | Gemini API authentication |

| `DATABASE_URL` | PostgreSQL connection string |

| `SQL_HOST` | PostgreSQL host |

| `SQL_USER` | PostgreSQL username |

| `SQL_PASSWORD` | PostgreSQL password |

| `SQL_DB_NAME` | PostgreSQL database name |

| `TAVILY_API_KEY` | Optional web search integration |

| `BRAVE_SEARCH_API_KEY` | Optional search integration |

| `VIRUSTOTAL_API_KEY` | Optional URL reputation integration |

| `DEEPGRAM_API_KEY` | Optional transcription integration |

| `SIGHTENGINE_API_USER` | Optional external detection provider |

| `SIGHTENGINE_API_SECRET` | Optional external detection provider |

| `HIVE_API_KEY` | Optional external detection provider |

| `ML_SERVICE_TOKEN` | Express-to-ML service authentication |



Additional variables are documented in the environment example files.



Never commit actual API keys, passwords, private tokens or production credentials.



## Build and Testing



Build the production frontend:



```bash

npm run build

```



Run TypeScript checks:



```bash

npm run lint

```



Run the available test suites:



```bash

npm test

```



Additional test commands:



```bash

npm run test:media

npm run test:comprehensive

npm run test:intelligence

```



Run tests with the required environment configuration and services available.



## Project Structure



```text

TruthLens-AI/

â”‚

â”œâ”€â”€ ml_service/

â”‚   â”œâ”€â”€ app/

â”‚   â”‚   â””â”€â”€ detectors/

â”‚   â”œâ”€â”€ requirements.txt

â”‚   â”œâ”€â”€ evaluate_models.py

â”‚   â””â”€â”€ SETUP_AND_TRAINING.md

â”‚

â”œâ”€â”€ public/

â”‚

â”œâ”€â”€ src/

â”‚   â”œâ”€â”€ assets/

â”‚   â”œâ”€â”€ components/

â”‚   â”œâ”€â”€ context/

â”‚   â”œâ”€â”€ db/

â”‚   â”œâ”€â”€ lib/

â”‚   â”œâ”€â”€ middleware/

â”‚   â”œâ”€â”€ pages/

â”‚   â””â”€â”€ types/

â”‚

â”œâ”€â”€ tests/

â”‚

â”œâ”€â”€ server.ts

â”œâ”€â”€ package.json

â”œâ”€â”€ vite.config.ts

â”œâ”€â”€ .env.example

â””â”€â”€ README.md

```



## Security and Privacy



\- Keep API keys and database credentials in environment variables.

\- Do not upload `.env` files or private service-account credentials.

\- Restrict production CORS origins to trusted domains.

\- Configure authentication and access controls before deployment.

\- Use HTTPS for production deployments.

\- Validate uploaded files and external URLs.

\- Review third-party provider privacy policies before sending user content to external services.



## Limitations



\- Detection results are probabilistic and can contain false positives and false negatives.

\- Not every optional detector is enabled by default.

\- Model performance depends on the checkpoint, training data and evaluation methodology.

\- External integrations require their own credentials and may have usage limits.

\- A detection result should not be treated as conclusive evidence without independent verification.



## License



No license has been specified yet. All rights reserved unless a license is added to this repository.



\---



**TruthLens AI**  

*Analyse. Verify. Understand.*


