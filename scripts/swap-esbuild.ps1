param([string]$ver='0.25.12')
$map = @{ '0.25.12'='025'; '0.21.5'='0215' }
$key = $map[$ver]
$src = "node_modules/.cache-esbuild/$key/esbuild.exe"
Copy-Item $src 'node_modules/@esbuild/win32-x64/esbuild.exe' -Force
& 'node_modules/@esbuild/win32-x64/esbuild.exe' --version
