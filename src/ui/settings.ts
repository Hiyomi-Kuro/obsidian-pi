import { Notice, PluginSettingTab, Setting, type App } from "obsidian";
import type { PiSettings, ProviderConfig } from "../types";
import { PROVIDER_PRESETS, getActiveProvider } from "../types";
import type { ProviderRegistry } from "../providers/registry";
import { fetchModelList } from "../providers/registry";
import type PiPlugin from "../main";
import { describeTools } from "../tools";
import type { ToolServices } from "../tools";

export class PiSettingTab extends PluginSettingTab {
	private pendingPreset = PROVIDER_PRESETS[0].id;
	private modelInputs = new Map<string, HTMLInputElement>();

	constructor(
		app: App,
		private readonly plugin: PiPlugin,
		private readonly registry: ProviderRegistry,
		private readonly toolServices: () => ToolServices,
	) {
		super(app, plugin);
	}

	private get settings(): PiSettings {
		return this.plugin.settings;
	}

	private async save(): Promise<void> {
		await this.plugin.saveSettings();
		this.registry.rebuild();
	}

	display(): void {
		const el = this.containerEl;
		el.empty();
		el.createEl("h2", { text: "Obsidian Pi" });
		el.createEl("p", {
			cls: "setting-item-description",
			text: "Pi agent inside your vault. Keys are stored in this vault's plugin data unless session-only keys are enabled.",
		});
		this.renderModel(el);
		this.renderProviders(el);
		this.renderPermissions(el);
		this.renderTools(el);
		this.renderAdvanced(el);
	}

	private renderModel(el: HTMLElement): void {
		el.createEl("h3", { text: "Model" });
		const active = getActiveProvider(this.settings);
		new Setting(el)
			.setName("Provider")
			.addDropdown((dropdown) => {
				for (const provider of this.settings.providers) dropdown.addOption(provider.id, provider.name || provider.id);
				dropdown.setValue(this.settings.activeProviderId);
				dropdown.onChange(async (value) => {
					this.settings.activeProviderId = value;
					this.settings.activeModelId = this.settings.providers.find((p) => p.id === value)?.models[0]?.id ?? "";
					await this.save();
					this.display();
				});
			});
		new Setting(el)
			.setName("Model")
			.addDropdown((dropdown) => {
				for (const model of active?.models ?? []) dropdown.addOption(model.id, model.name || model.id);
				dropdown.setValue(this.settings.activeModelId);
				dropdown.onChange(async (value) => {
					this.settings.activeModelId = value;
					await this.save();
				});
			});
		new Setting(el)
			.setName("Thinking level")
			.addDropdown((dropdown) => {
				for (const level of ["off", "minimal", "low", "medium", "high", "xhigh", "max"]) dropdown.addOption(level, level);
				dropdown.setValue(this.settings.thinkingLevel);
				dropdown.onChange(async (value) => {
					this.settings.thinkingLevel = value as PiSettings["thinkingLevel"];
					await this.save();
				});
			});
		new Setting(el)
			.setName("Temperature")
			.addSlider((slider) =>
				slider.setLimits(0, 2, 0.1).setValue(this.settings.temperature).onChange(async (value) => {
					this.settings.temperature = value;
					await this.save();
				}),
			);
	}

	private renderProviders(el: HTMLElement): void {
		el.createEl("h3", { text: "Providers" });
		for (const provider of this.settings.providers) this.renderProvider(el, provider);
		new Setting(el)
			.setName("Add provider")
			.setDesc("Start from a preset, then adjust the base URL and models.")
			.addDropdown((dropdown) => {
				for (const preset of PROVIDER_PRESETS) dropdown.addOption(preset.id, preset.name);
				dropdown.setValue(this.pendingPreset);
				dropdown.onChange((value) => (this.pendingPreset = value));
			})
			.addButton((button) =>
				button.setButtonText("Add").onClick(async () => {
					const preset = PROVIDER_PRESETS.find((entry) => entry.id === this.pendingPreset) ?? PROVIDER_PRESETS[0];
					let id = preset.id;
					let counter = 2;
					while (this.settings.providers.some((entry) => entry.id === id)) id = `${preset.id}-${counter++}`;
					this.settings.providers.push({
						id,
						name: preset.name,
						api: preset.api,
						baseUrl: preset.baseUrl,
						apiKey: "",
						models: preset.models.map((model) => ({ ...model })),
						network: "auto",
					});
					if (!this.settings.activeProviderId) {
						this.settings.activeProviderId = id;
						this.settings.activeModelId = preset.models[0]?.id ?? "";
					}
					await this.save();
					this.display();
				}),
			);
	}

	private renderProvider(el: HTMLElement, provider: ProviderConfig): void {
		const card = el.createDiv({ cls: "pi-provider-card" });
		card.createEl("h4", { text: provider.name || provider.id });

		new Setting(card).setName("API").addDropdown((dropdown) => {
			for (const api of ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"]) dropdown.addOption(api, api);
			dropdown.setValue(provider.api);
			dropdown.onChange(async (value) => {
				provider.api = value as ProviderConfig["api"];
				await this.save();
			});
		});

		new Setting(card).setName("Base URL").addText((text) =>
			text.setValue(provider.baseUrl).onChange(async (value) => {
				provider.baseUrl = value.trim().replace(/\/+$/, "");
				await this.save();
			}),
		);

		new Setting(card)
			.setName("API key")
			.setDesc(this.settings.rememberKeys ? "Stored in this vault." : "Session only.")
			.addText((text) => {
				text.inputEl.type = "password";
				text.setValue(provider.apiKey).onChange(async (value) => {
					if (this.settings.rememberKeys) provider.apiKey = value.trim();
					else this.settings.ephemeralKeys[provider.id] = value.trim();
					await this.save();
				});
			})
			.addButton((button) =>
				button.setButtonText("Test").onClick(async () => {
					try {
						const models = await fetchModelList(provider, this.plugin.fetchFor(provider.id));
						new Notice(`${provider.name}: ${models.length} models listed.`);
					} catch (error) {
						new Notice(`${provider.name}: ${error instanceof Error ? error.message : String(error)}`, 6000);
					}
				}),
			);

		new Setting(card)
			.setName("Transport")
			.addDropdown((dropdown) => {
				dropdown.addOption("auto", "Auto (stream, fall back)");
				dropdown.addOption("web", "WebView fetch only");
				dropdown.addOption("requestUrl", "requestUrl (buffered)");
				dropdown.setValue(provider.network);
				dropdown.onChange(async (value) => {
					provider.network = value as ProviderConfig["network"];
					await this.save();
				});
			});

		for (const model of [...provider.models]) {
			new Setting(card)
				.setName(model.id)
				.addText((text) =>
					text.setPlaceholder("label").setValue(model.name ?? "").onChange(async (value) => {
						model.name = value || undefined;
						await this.save();
					}),
				)
				.addText((text) => {
					text.inputEl.type = "number";
					text.setPlaceholder("context");
					text.setValue(String(model.contextWindow ?? ""));
					text.onChange(async (value) => {
						model.contextWindow = value ? Number(value) : undefined;
						await this.save();
					});
				})
				.addButton((button) =>
					button.setIcon("trash").onClick(async () => {
						provider.models = provider.models.filter((entry) => entry.id !== model.id);
						await this.save();
						this.display();
					}),
				);
		}

		new Setting(card)
			.setName("Add model")
			.addText((text) => {
				text.setPlaceholder("model id");
				this.modelInputs.set(provider.id, text.inputEl);
			})
			.addButton((button) =>
				button.setButtonText("Add").onClick(async () => {
					const id = this.modelInputs.get(provider.id)?.value.trim();
					if (!id) return;
					if (!provider.models.some((model) => model.id === id)) provider.models.push({ id });
					if (!this.settings.activeModelId) {
						this.settings.activeProviderId = provider.id;
						this.settings.activeModelId = id;
					}
					await this.save();
					this.display();
				}),
			)
			.addButton((button) =>
				button.setButtonText("Fetch list").onClick(async () => {
					try {
						const models = await fetchModelList(provider, this.plugin.fetchFor(provider.id));
						let added = 0;
						for (const model of models) {
							if (!provider.models.some((entry) => entry.id === model.id)) {
								provider.models.push({ id: model.id, contextWindow: model.contextWindow });
								added += 1;
							}
						}
						await this.save();
						new Notice(`Added ${added} model(s).`);
						this.display();
					} catch (error) {
						new Notice(`Could not fetch models: ${error instanceof Error ? error.message : String(error)}`, 6000);
					}
				}),
			);

		new Setting(card).setName("Remove provider").addButton((button) =>
			button.setButtonText("Delete").setWarning().onClick(async () => {
				this.settings.providers = this.settings.providers.filter((entry) => entry.id !== provider.id);
				if (this.settings.activeProviderId === provider.id) {
					this.settings.activeProviderId = this.settings.providers[0]?.id ?? "";
					this.settings.activeModelId = this.settings.providers[0]?.models[0]?.id ?? "";
				}
				await this.save();
				this.display();
			}),
		);
	}

	private renderPermissions(el: HTMLElement): void {
		el.createEl("h3", { text: "Permissions" });
		new Setting(el)
			.setName("Mode")
			.setDesc("read-only blocks writes; confirm asks before every change; auto applies changes inside the allowlist.")
			.addDropdown((dropdown) => {
				dropdown.addOption("read-only", "Read only");
				dropdown.addOption("confirm", "Confirm changes");
				dropdown.addOption("auto", "Auto execute");
				dropdown.setValue(this.settings.permissionMode);
				dropdown.onChange(async (value) => {
					this.settings.permissionMode = value as PiSettings["permissionMode"];
					await this.save();
				});
			});
		new Setting(el)
			.setName("Writable folders")
			.setDesc("One per line. Empty means the whole vault except protected paths.")
			.addTextArea((area) =>
				area.setValue(this.settings.writeAllowlist.join("\n")).onChange(async (value) => {
					this.settings.writeAllowlist = value.split("\n").map((line) => line.trim()).filter(Boolean);
					await this.save();
				}),
			);
		new Setting(el)
			.setName("Readable folders")
			.setDesc("Restrict reads; empty means the whole vault.")
			.addTextArea((area) =>
				area.setValue(this.settings.readableFolders.join("\n")).onChange(async (value) => {
					this.settings.readableFolders = value.split("\n").map((line) => line.trim()).filter(Boolean);
					await this.save();
				}),
			);
	}

	private renderTools(el: HTMLElement): void {
		el.createEl("h3", { text: "Tools" });
		el.createEl("p", { cls: "setting-item-description", text: "Disabled tools are not declared to the model." });
		for (const tool of describeTools(this.toolServices())) {
			new Setting(el)
				.setName(tool.name)
				.setDesc(`${tool.category} · ${tool.description}`)
				.addToggle((toggle) =>
					toggle.setValue(!this.settings.disabledTools.includes(tool.name)).onChange(async (value) => {
						this.settings.disabledTools = value
							? this.settings.disabledTools.filter((entry) => entry !== tool.name)
							: [...new Set([...this.settings.disabledTools, tool.name])];
						await this.save();
					}),
				);
		}
	}

	private renderAdvanced(el: HTMLElement): void {
		el.createEl("h3", { text: "Context and data" });
		new Setting(el).setName("Data folder").addText((text) =>
			text.setValue(this.settings.dataDir).onChange(async (value) => {
				this.settings.dataDir = value.trim() || "Pi";
				await this.save();
			}),
		);
		new Setting(el).setName("Enable skills").addToggle((toggle) =>
			toggle.setValue(this.settings.skillsEnabled).onChange(async (value) => {
				this.settings.skillsEnabled = value;
				await this.save();
			}),
		);
		new Setting(el).setName("Load AGENTS.md").addToggle((toggle) =>
			toggle.setValue(this.settings.agentsMdEnabled).onChange(async (value) => {
				this.settings.agentsMdEnabled = value;
				await this.save();
			}),
		);
		new Setting(el).setName("Context compaction").addToggle((toggle) =>
			toggle.setValue(this.settings.compactionEnabled).onChange(async (value) => {
				this.settings.compactionEnabled = value;
				await this.save();
			}),
		);
		new Setting(el).setName("Context budget (tokens)").addText((text) => {
			text.inputEl.type = "number";
			text.setValue(String(this.settings.contextBudgetTokens)).onChange(async (value) => {
				this.settings.contextBudgetTokens = Number(value) || this.settings.contextBudgetTokens;
				await this.save();
			});
		});
		new Setting(el).setName("Max tool output (characters)").addText((text) => {
			text.inputEl.type = "number";
			text.setValue(String(this.settings.maxToolResultChars)).onChange(async (value) => {
				this.settings.maxToolResultChars = Number(value) || this.settings.maxToolResultChars;
				await this.save();
			});
		});
		new Setting(el)
			.setName("Remember API keys")
			.setDesc("Off keeps keys in memory for this session. Obsidian has no secure keystore for plugins.")
			.addToggle((toggle) =>
				toggle.setValue(this.settings.rememberKeys).onChange(async (value) => {
					this.settings.rememberKeys = value;
					await this.save();
					this.display();
				}),
			);
		new Setting(el).setName("Additional system instructions").addTextArea((area) =>
			area.setValue(this.settings.systemPromptAppendix).onChange(async (value) => {
				this.settings.systemPromptAppendix = value;
				await this.save();
			}),
		);
	}
}
