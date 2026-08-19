// Config de vitest SIN importar "vitest/config": el archivo se carga por
// vite al correr los tests y no necesita sus tipos (así el typecheck del
// proyecto y el linter standalone no dependen de los .d.ts de vite).
export default {
	test: {
		include: ["pi-frida-enterprise/test/**/*.test.ts"],
		// Los live tests (FRIDA_ENTERPRISE_LIVE=1) se auto-saltan sin la env.
		testTimeout: 60_000,
	},
};
