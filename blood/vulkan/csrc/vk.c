/* Vulkan's calls take nested structs of pointers, which Blood cannot build. This file turns the few the
   port needs into calls with plain numbers. It decides nothing: which device, shader, barrier or
   submission is Blood's business (device.blood, program.blood). Elsewhere there is no GPU to
   open: the calls are there so that the packages link, and their tests find nothing to test. */
#if defined(__linux__) || defined(_WIN32)
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <pthread.h>
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <vulkan/vulkan.h>

#define SLOTS 12
#define PUSH_BYTES 256
#define FACTS 20
#define MOVERS 4

typedef struct {
	VkInstance instance;
	VkPhysicalDevice physical;
	VkDevice device;
	VkQueue queue;
	uint32_t family;
	VkCommandPool pool;
	VkDescriptorSetLayout slots;
	VkPipelineLayout layout;
	VkPipelineCache cache;
	VkSemaphore timeline;
	uint64_t submitted;
	VkPhysicalDeviceMemoryProperties memory;
	VkPhysicalDeviceProperties properties;
	uint64_t facts[FACTS];
	PFN_vkCmdPushDescriptorSetKHR push;
	char said[512];
	/* the kind of memory that is the GPU's own and out of the processor's reach, if that is where its memory is */
	uint32_t own_type;
	/* copies and fills: their commands, and the count of the timeline that ends each; the last one's, and
	   whether one could not be handed over */
	VkCommandBuffer movers[MOVERS];
	uint64_t moves[MOVERS], moved;
	int unmoved;
	/* the driver is asked what it made of each shader */
	int vitals;
} Ctx;

enum { F_VENDOR, F_TYPE, F_MAX_BUFFER, F_SHARED, F_INT8_MATRIX, F_F16_MATRIX, F_DOT8, F_SUBGROUP, F_SUB_MIN, F_SUB_MAX, F_RTE16, F_DENORM16, F_DENORM32, F_ALIGN, F_ROBUST, F_DRIVER, F_CORES, F_GROUPS, F_FLOAT8, F_OWN };

static __thread char trouble[512];

/* A clock that only goes forward, in microseconds. */
static uint64_t now_us(void) {
#ifdef _WIN32
	LARGE_INTEGER ticks, rate;
	QueryPerformanceCounter(&ticks);
	QueryPerformanceFrequency(&rate);
	return (uint64_t) ((double) ticks.QuadPart * 1e6 / (double) rate.QuadPart);
#else
	struct timespec t;
	clock_gettime(CLOCK_MONOTONIC, &t);
	return (uint64_t) t.tv_sec * 1000000 + (uint64_t) t.tv_nsec / 1000;
#endif
}

static uint64_t failed(const char *what, VkResult r) {
	snprintf(trouble, sizeof trouble, "%s%s (Vulkan error %d)", r == VK_ERROR_OUT_OF_DEVICE_MEMORY || r == VK_ERROR_OUT_OF_HOST_MEMORY ? "out of GPU memory: " : "", what, (int) r);
	return 0;
}

/* What the last call that failed on this thread said. */
void yue_vk_trouble(uint8_t *out, uint64_t n) { snprintf((char *) out, n, "%s", trouble); }

static int has(const VkExtensionProperties *list, uint32_t n, const char *name) {
	for (uint32_t i = 0; i < n; i++) if (!strcmp(list[i].extensionName, name)) return 1;
	return 0;
}

void yue_vk_close(uint64_t ctx);

/* The type of the GPU's own memory, if the driver keeps the bulk of that from the processor; else none. Where the
   processor reaches the largest heap the GPU calls its own, as with Mesa on a GPU without memory of its own,
   nothing is faster than that. AMD's driver on Windows shows such a GPU three heaps: its own, the system's, and
   256 MB of its own that both reach. The GPU reads the first 5 to 10% faster than the second. */
static uint32_t own_memory(const VkPhysicalDeviceMemoryProperties *m) {
	uint32_t best = UINT32_MAX;
	for (uint32_t i = 0; i < m->memoryTypeCount; i++) {
		/* that and nothing else: other kinds are protected, or not cached by the GPU */
		if (m->memoryTypes[i].propertyFlags != VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT) continue;
		if (best == UINT32_MAX || m->memoryHeaps[m->memoryTypes[i].heapIndex].size > m->memoryHeaps[m->memoryTypes[best].heapIndex].size) best = i;
	}
	if (best == UINT32_MAX) return best;
	const VkDeviceSize size = m->memoryHeaps[m->memoryTypes[best].heapIndex].size;
	const VkMemoryPropertyFlags both = VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT | VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT;
	for (uint32_t i = 0; i < m->memoryTypeCount; i++)
		if ((m->memoryTypes[i].propertyFlags & both) == both && m->memoryHeaps[m->memoryTypes[i].heapIndex].size >= size / 2) return UINT32_MAX;
	return best;
}

/* Opens GPU number `index` of those that are not a processor. With `vitals` the driver keeps what yue_vk_vitals tells,
   if it can. That may change what else it does, so it is for looking into things only. */
uint64_t yue_vk_open(uint32_t index, uint32_t vitals) {
	Ctx *c = calloc(1, sizeof *c);
	VkApplicationInfo app = { VK_STRUCTURE_TYPE_APPLICATION_INFO, NULL, "yue2", 1, "yue2", 1, VK_API_VERSION_1_3 };
	VkInstanceCreateInfo ici = { VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO, NULL, 0, &app, 0, NULL, 0, NULL };
	VkResult r = vkCreateInstance(&ici, NULL, &c->instance);
	if (r) { free(c); return failed("Vulkan does not start here", r); }
	uint32_t n = 0;
	vkEnumeratePhysicalDevices(c->instance, &n, NULL);
	VkPhysicalDevice *all = calloc(n + 1, sizeof *all);
	vkEnumeratePhysicalDevices(c->instance, &n, all);
	for (uint32_t i = 0, k = 0; i < n; i++) {
		vkGetPhysicalDeviceProperties(all[i], &c->properties);
		if (c->properties.deviceType == VK_PHYSICAL_DEVICE_TYPE_CPU) continue;
		if (k++ == index) { c->physical = all[i]; break; }
	}
	free(all);
	if (!c->physical) { vkDestroyInstance(c->instance, NULL); free(c); return failed("this machine has no such Vulkan GPU", 0); }
	if (c->properties.apiVersion < VK_API_VERSION_1_3) { vkDestroyInstance(c->instance, NULL); free(c); return failed("the GPU's driver is older than Vulkan 1.3", 0); }
	vkGetPhysicalDeviceMemoryProperties(c->physical, &c->memory);
	c->own_type = own_memory(&c->memory);

	uint32_t ne = 0;
	vkEnumerateDeviceExtensionProperties(c->physical, NULL, &ne, NULL);
	VkExtensionProperties *ext = calloc(ne + 1, sizeof *ext);
	vkEnumerateDeviceExtensionProperties(c->physical, NULL, &ne, ext);
	int cm = has(ext, ne, VK_KHR_COOPERATIVE_MATRIX_EXTENSION_NAME);
	int rob = has(ext, ne, VK_EXT_PIPELINE_ROBUSTNESS_EXTENSION_NAME);
#ifdef VK_KHR_shader_bfloat16
	int bf = has(ext, ne, VK_KHR_SHADER_BFLOAT16_EXTENSION_NAME);
#endif
	int push = has(ext, ne, VK_KHR_PUSH_DESCRIPTOR_EXTENSION_NAME);
	/* by its name: headers older than the extension have no word for it */
	int float8 = has(ext, ne, "VK_EXT_shader_float8");
	int amd = has(ext, ne, VK_AMD_SHADER_CORE_PROPERTIES_2_EXTENSION_NAME);
	c->vitals = vitals && has(ext, ne, VK_KHR_PIPELINE_EXECUTABLE_PROPERTIES_EXTENSION_NAME);
	free(ext);
	if (!push) { vkDestroyInstance(c->instance, NULL); free(c); return failed("the GPU's driver has no push descriptors", 0); }

	/* properties */
	VkPhysicalDeviceShaderCoreProperties2AMD pamd = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_SHADER_CORE_PROPERTIES_2_AMD };
	VkPhysicalDeviceVulkan13Properties p13 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_3_PROPERTIES, amd ? &pamd : NULL };
	VkPhysicalDeviceVulkan12Properties p12 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_2_PROPERTIES, &p13 };
	VkPhysicalDeviceVulkan11Properties p11 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_1_PROPERTIES, &p12 };
	VkPhysicalDeviceProperties2 p2 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PROPERTIES_2, &p11 };
	vkGetPhysicalDeviceProperties2(c->physical, &p2);
	c->facts[F_VENDOR] = c->properties.vendorID;
	c->facts[F_TYPE] = c->properties.deviceType;
	c->facts[F_MAX_BUFFER] = c->properties.limits.maxStorageBufferRange < p11.maxMemoryAllocationSize ? c->properties.limits.maxStorageBufferRange : p11.maxMemoryAllocationSize;
	c->facts[F_SHARED] = c->properties.limits.maxComputeSharedMemorySize;
	c->facts[F_DOT8] = p13.integerDotProduct4x8BitPackedSignedAccelerated;
	c->facts[F_SUBGROUP] = p11.subgroupSize;
	c->facts[F_SUB_MIN] = p13.minSubgroupSize;
	c->facts[F_SUB_MAX] = p13.maxSubgroupSize;
	c->facts[F_RTE16] = p12.shaderRoundingModeRTEFloat16;
	c->facts[F_DENORM16] = p12.shaderDenormPreserveFloat16;
	c->facts[F_DENORM32] = p12.shaderDenormPreserveFloat32;
	c->facts[F_ALIGN] = c->properties.limits.minStorageBufferOffsetAlignment;
	c->facts[F_DRIVER] = p12.driverID;
	c->facts[F_CORES] = pamd.activeComputeUnitCount;
	c->facts[F_FLOAT8] = float8;
	c->facts[F_GROUPS] = c->properties.limits.maxComputeWorkGroupCount[0];
	c->facts[F_OWN] = c->own_type != UINT32_MAX;

	/* features: what the device has of what the shaders use */
#ifdef VK_KHR_shader_bfloat16
	VkPhysicalDeviceShaderBfloat16FeaturesKHR fbf = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_SHADER_BFLOAT16_FEATURES_KHR };
#endif
	VkPhysicalDeviceCooperativeMatrixFeaturesKHR fcm = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_COOPERATIVE_MATRIX_FEATURES_KHR };
	VkPhysicalDevicePipelineExecutablePropertiesFeaturesKHR fvit = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PIPELINE_EXECUTABLE_PROPERTIES_FEATURES_KHR };
	VkPhysicalDevicePipelineRobustnessFeaturesEXT frob = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PIPELINE_ROBUSTNESS_FEATURES_EXT };
	VkPhysicalDeviceVulkan13Features f13 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_3_FEATURES };
	VkPhysicalDeviceVulkan12Features f12 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_2_FEATURES, &f13 };
	VkPhysicalDeviceVulkan11Features f11 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_1_FEATURES, &f12 };
	VkPhysicalDeviceFeatures2 f2 = { VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2, &f11 };
	void **end = &f13.pNext;
	const char *want[8];
	uint32_t nw = 0;
	want[nw++] = VK_KHR_PUSH_DESCRIPTOR_EXTENSION_NAME;
	if (cm) { *end = &fcm; end = &fcm.pNext; want[nw++] = VK_KHR_COOPERATIVE_MATRIX_EXTENSION_NAME; }
	if (rob) { *end = &frob; end = &frob.pNext; want[nw++] = VK_EXT_PIPELINE_ROBUSTNESS_EXTENSION_NAME; }
#ifdef VK_KHR_shader_bfloat16
	if (bf) { *end = &fbf; end = &fbf.pNext; want[nw++] = VK_KHR_SHADER_BFLOAT16_EXTENSION_NAME; }
#endif
	if (c->vitals) { *end = &fvit; end = &fvit.pNext; want[nw++] = VK_KHR_PIPELINE_EXECUTABLE_PROPERTIES_EXTENSION_NAME; }
	vkGetPhysicalDeviceFeatures2(c->physical, &f2);
	if (!fvit.pipelineExecutableInfo) c->vitals = 0;
	fcm.cooperativeMatrixRobustBufferAccess = 0;
	c->facts[F_ROBUST] = frob.pipelineRobustness;
	if (!f12.timelineSemaphore || !f12.shaderFloat16 || !f12.shaderInt8 || !f11.storageBuffer16BitAccess || !f12.storageBuffer8BitAccess || !f13.computeFullSubgroups || !f13.subgroupSizeControl || !f12.bufferDeviceAddress || !f2.features.shaderInt64 || !f2.features.shaderInt16) {
		vkDestroyInstance(c->instance, NULL); free(c);
		return failed("the GPU lacks something the shaders need: 8 and 16 bit values or subgroups of a chosen size", 0);
	}
	if (fcm.cooperativeMatrix) {
		PFN_vkGetPhysicalDeviceCooperativeMatrixPropertiesKHR get = (PFN_vkGetPhysicalDeviceCooperativeMatrixPropertiesKHR) vkGetInstanceProcAddr(c->instance, "vkGetPhysicalDeviceCooperativeMatrixPropertiesKHR");
		uint32_t m = 0;
		get(c->physical, &m, NULL);
		VkCooperativeMatrixPropertiesKHR *k = calloc(m + 1, sizeof *k);
		for (uint32_t i = 0; i < m; i++) k[i].sType = VK_STRUCTURE_TYPE_COOPERATIVE_MATRIX_PROPERTIES_KHR;
		get(c->physical, &m, k);
		for (uint32_t i = 0; i < m; i++) {
			if (k[i].MSize != 16 || k[i].NSize != 16 || k[i].KSize != 16 || k[i].scope != VK_SCOPE_SUBGROUP_KHR || k[i].saturatingAccumulation) continue;
			if (k[i].AType == VK_COMPONENT_TYPE_SINT8_KHR && k[i].BType == VK_COMPONENT_TYPE_SINT8_KHR && k[i].CType == VK_COMPONENT_TYPE_SINT32_KHR && k[i].ResultType == k[i].CType) c->facts[F_INT8_MATRIX] = 1;
			if (k[i].AType == VK_COMPONENT_TYPE_FLOAT16_KHR && k[i].BType == VK_COMPONENT_TYPE_FLOAT16_KHR && k[i].CType == VK_COMPONENT_TYPE_FLOAT32_KHR && k[i].ResultType == k[i].CType) c->facts[F_F16_MATRIX] = 1;
		}
		free(k);
	}

	/* a queue that only computes: the desktop's work has its own */
	uint32_t nq = 0;
	vkGetPhysicalDeviceQueueFamilyProperties(c->physical, &nq, NULL);
	VkQueueFamilyProperties *q = calloc(nq + 1, sizeof *q);
	vkGetPhysicalDeviceQueueFamilyProperties(c->physical, &nq, q);
	c->family = UINT32_MAX;
	for (uint32_t i = 0; i < nq; i++) if ((q[i].queueFlags & VK_QUEUE_COMPUTE_BIT) && !(q[i].queueFlags & VK_QUEUE_GRAPHICS_BIT)) { c->family = i; break; }
	for (uint32_t i = 0; i < nq && c->family == UINT32_MAX; i++) if (q[i].queueFlags & VK_QUEUE_COMPUTE_BIT) c->family = i;
	free(q);

	if (c->family == UINT32_MAX || c->properties.limits.maxPushConstantsSize < PUSH_BYTES) {
		vkDestroyInstance(c->instance, NULL); free(c);
		return failed("the GPU cannot compute, or takes too few arguments", 0);
	}

	float one = 1.0f;
	VkDeviceQueueCreateInfo qci = { VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO, NULL, 0, c->family, 1, &one };
	VkDeviceCreateInfo dci = { VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO, &f2, 0, 1, &qci, 0, NULL, nw, want, NULL };
	r = vkCreateDevice(c->physical, &dci, NULL, &c->device);
	if (r) { vkDestroyInstance(c->instance, NULL); free(c); return failed("the GPU cannot be opened", r); }
	vkGetDeviceQueue(c->device, c->family, 0, &c->queue);
	c->push = (PFN_vkCmdPushDescriptorSetKHR) vkGetDeviceProcAddr(c->device, "vkCmdPushDescriptorSetKHR");

	VkCommandPoolCreateInfo pci = { VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO, NULL, VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT, c->family };
	r = vkCreateCommandPool(c->device, &pci, NULL, &c->pool);
	VkDescriptorSetLayoutBinding b[SLOTS];
	for (uint32_t i = 0; i < SLOTS; i++) b[i] = (VkDescriptorSetLayoutBinding) { i, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, NULL };
	VkDescriptorSetLayoutCreateInfo sci = { VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, NULL, VK_DESCRIPTOR_SET_LAYOUT_CREATE_PUSH_DESCRIPTOR_BIT_KHR, SLOTS, b };
	if (!r) r = vkCreateDescriptorSetLayout(c->device, &sci, NULL, &c->slots);
	VkPushConstantRange range = { VK_SHADER_STAGE_COMPUTE_BIT, 0, PUSH_BYTES };
	VkPipelineLayoutCreateInfo lci = { VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO, NULL, 0, 1, &c->slots, 1, &range };
	if (!r) r = vkCreatePipelineLayout(c->device, &lci, NULL, &c->layout);
	VkPipelineCacheCreateInfo cci = { VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO };
	if (!r) r = vkCreatePipelineCache(c->device, &cci, NULL, &c->cache);
	VkSemaphoreTypeCreateInfo tci = { VK_STRUCTURE_TYPE_SEMAPHORE_TYPE_CREATE_INFO, NULL, VK_SEMAPHORE_TYPE_TIMELINE, 0 };
	VkSemaphoreCreateInfo seci = { VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO, &tci, 0 };
	if (!r) r = vkCreateSemaphore(c->device, &seci, NULL, &c->timeline);
	VkCommandBufferAllocateInfo mai = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, NULL, c->pool, VK_COMMAND_BUFFER_LEVEL_PRIMARY, MOVERS };
	if (!r) r = vkAllocateCommandBuffers(c->device, &mai, c->movers);
	if (r) {
		/* destroying what was never made does nothing */
		yue_vk_close((uint64_t) (uintptr_t) c);
		return failed("the GPU cannot be opened", r);
	}
	return (uint64_t) (uintptr_t) c;
}

void yue_vk_close(uint64_t ctx) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	vkDeviceWaitIdle(c->device);
	vkDestroySemaphore(c->device, c->timeline, NULL);
	vkDestroyPipelineCache(c->device, c->cache, NULL);
	vkDestroyPipelineLayout(c->device, c->layout, NULL);
	vkDestroyDescriptorSetLayout(c->device, c->slots, NULL);
	vkDestroyCommandPool(c->device, c->pool, NULL);
	vkDestroyDevice(c->device, NULL);
	vkDestroyInstance(c->instance, NULL);
	free(c);
}

void yue_vk_name(uint64_t ctx, uint8_t *out, uint64_t n) { snprintf((char *) out, n, "%s", ((Ctx *) (uintptr_t) ctx)->properties.deviceName); }

uint64_t yue_vk_fact(uint64_t ctx, uint32_t which) { return which < FACTS ? ((Ctx *) (uintptr_t) ctx)->facts[which] : 0; }

/* Memory both sides reach. The GPU reads its own fastest; with `reads` 1 the processor reads it at full speed
   too, from its cache. With `reads` 2 the processor need not reach it: the GPU's own, if the driver keeps that apart
   and has room. `out` gets the buffer, its memory, and where the processor (0 for nowhere) and the GPU see it. */
uint64_t yue_vk_buffer(uint64_t ctx, uint64_t len, uint32_t reads, uint64_t *out) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	VkBufferCreateInfo bci = { VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO, NULL, 0, len, VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT | VK_BUFFER_USAGE_SHADER_DEVICE_ADDRESS_BIT, VK_SHARING_MODE_EXCLUSIVE, 0, NULL };
	VkBuffer b;
	VkResult r = vkCreateBuffer(c->device, &bci, NULL, &b);
	if (r) return failed("no buffer", r);
	VkMemoryRequirements need;
	vkGetBufferMemoryRequirements(c->device, b, &need);
	const VkMemoryPropertyFlags see = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
	const VkMemoryPropertyFlags own = see | VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT, cached = see | VK_MEMORY_PROPERTY_HOST_CACHED_BIT;
	const VkMemoryPropertyFlags order[3] = { reads ? cached : own, reads ? own : cached, see };
	const int apart = reads == 2 && c->own_type != UINT32_MAX;
	uint32_t type = 0;
	VkDeviceMemory m = VK_NULL_HANDLE;
	r = VK_ERROR_OUT_OF_DEVICE_MEMORY;
	for (int k = apart ? -1 : 0; k < 3 && !m; k++) {
		for (uint32_t i = 0; i < c->memory.memoryTypeCount && !m; i++) {
			if (!(need.memoryTypeBits >> i & 1) || (k < 0 ? i != c->own_type : (c->memory.memoryTypes[i].propertyFlags & order[k]) != order[k])) continue;
			/* AMD's kinds that no cache keeps want a feature of their own */
			if (c->memory.memoryTypes[i].propertyFlags & (VK_MEMORY_PROPERTY_DEVICE_COHERENT_BIT_AMD | VK_MEMORY_PROPERTY_DEVICE_UNCACHED_BIT_AMD)) continue;
			type = i;
			VkMemoryAllocateFlagsInfo fi = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_FLAGS_INFO, NULL, VK_MEMORY_ALLOCATE_DEVICE_ADDRESS_BIT, 0 };
			VkMemoryAllocateInfo ai = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, &fi, need.size, i };
			r = vkAllocateMemory(c->device, &ai, NULL, &m);
			if (r) m = VK_NULL_HANDLE;
		}
	}
	void *at = NULL;
	if (m) r = vkBindBufferMemory(c->device, b, m, 0);
	if (m && !r && (c->memory.memoryTypes[type].propertyFlags & VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT)) r = vkMapMemory(c->device, m, 0, VK_WHOLE_SIZE, 0, &at);
	if (r) {
		vkDestroyBuffer(c->device, b, NULL);
		if (m) vkFreeMemory(c->device, m, NULL);
		return failed("no memory", r);
	}
	VkBufferDeviceAddressInfo dai = { VK_STRUCTURE_TYPE_BUFFER_DEVICE_ADDRESS_INFO, NULL, b };
	out[0] = (uint64_t) b;
	out[1] = (uint64_t) m;
	out[2] = (uint64_t) (uintptr_t) at;
	out[3] = vkGetBufferDeviceAddress(c->device, &dai);
	return 1;
}

uint64_t yue_vk_wait(uint64_t ctx, uint64_t value, uint64_t spin);

void yue_vk_free(uint64_t ctx, uint64_t buffer, uint64_t memory) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	/* nobody waits for copies and fills: one may still use it */
	if (c->moved) yue_vk_wait(ctx, c->moved, 0);
	c->moved = 0;
	vkDestroyBuffer(c->device, (VkBuffer) buffer, NULL);
	vkFreeMemory(c->device, (VkDeviceMemory) memory, NULL);
}

/* A pipeline, which a thread of its own builds: a driver that has not seen the shader before can take most of a
   second for one, and AMD's took 7 s for those of a first prompt one after another. Whoever records it waits. */
typedef struct {
	Ctx *c;
	uint32_t *words;
	uint64_t bytes;
	uint32_t spec[64], nspec, subgroup, flags;
	VkPipeline made;
	VkResult result;
	int busy;
#ifdef _WIN32
	HANDLE thread;
#else
	pthread_t thread;
#endif
} Pipeline;

static void build(Pipeline *b) {
	Ctx *c = b->c;
	VkShaderModuleCreateInfo mci = { VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, NULL, 0, b->bytes, b->words };
	VkShaderModule module;
	b->result = vkCreateShaderModule(c->device, &mci, NULL, &module);
	if (b->result) return;
	VkSpecializationMapEntry e[64];
	for (uint32_t i = 0; i < b->nspec; i++) e[i] = (VkSpecializationMapEntry) { i, i * 4, 4 };
	VkSpecializationInfo si = { b->nspec, e, b->nspec * 4, b->spec };
	VkPipelineShaderStageRequiredSubgroupSizeCreateInfo sub = { VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_REQUIRED_SUBGROUP_SIZE_CREATE_INFO, NULL, b->subgroup };
	VkPipelineRobustnessCreateInfoEXT rob = { VK_STRUCTURE_TYPE_PIPELINE_ROBUSTNESS_CREATE_INFO_EXT, NULL, VK_PIPELINE_ROBUSTNESS_BUFFER_BEHAVIOR_DISABLED_EXT, VK_PIPELINE_ROBUSTNESS_BUFFER_BEHAVIOR_DISABLED_EXT, VK_PIPELINE_ROBUSTNESS_BUFFER_BEHAVIOR_DEVICE_DEFAULT_EXT, VK_PIPELINE_ROBUSTNESS_IMAGE_BEHAVIOR_DEVICE_DEFAULT_EXT };
	VkComputePipelineCreateInfo pci = { VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO, (b->flags & 2) && c->facts[F_ROBUST] ? &rob : NULL, c->vitals ? VK_PIPELINE_CREATE_CAPTURE_STATISTICS_BIT_KHR : 0,
		{ VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, b->subgroup ? &sub : NULL, b->flags & 1 ? VK_PIPELINE_SHADER_STAGE_CREATE_REQUIRE_FULL_SUBGROUPS_BIT : 0, VK_SHADER_STAGE_COMPUTE_BIT, module, "main", &si },
		c->layout, VK_NULL_HANDLE, 0 };
	b->result = vkCreateComputePipelines(c->device, c->cache, 1, &pci, NULL, &b->made);
	vkDestroyShaderModule(c->device, module, NULL);
}

#ifdef _WIN32
static DWORD WINAPI build_there(void *b) { build(b); return 0; }
#else
static void *build_there(void *b) { build(b); return NULL; }
#endif

/* Waits until it is built. Its result says whether it was. */
static Pipeline *ready(uint64_t p) {
	Pipeline *b = (Pipeline *) (uintptr_t) p;
	if (b->busy) {
#ifdef _WIN32
		WaitForSingleObject(b->thread, INFINITE);
		CloseHandle(b->thread);
#else
		pthread_join(b->thread, NULL);
#endif
		b->busy = 0;
		free(b->words);
		b->words = NULL;
	}
	return b;
}

/* A shader's words, its specialization constants (numbered from 0), the subgroup size it must have or 0,
   and flags: 1 full subgroups, 2 no bounds checks. That it does not build is told when commands with it end. */
uint64_t yue_vk_pipeline(uint64_t ctx, const uint8_t *code, uint64_t bytes, const uint32_t *spec, uint64_t nspec, uint32_t subgroup, uint32_t flags) {
	if (nspec > 64) return failed("a shader has too many constants", 0);
	Pipeline *b = calloc(1, sizeof *b);
	uint32_t *words = malloc(bytes);
	if (!b || !words) { free(b); free(words); return failed("a shader was refused", VK_ERROR_OUT_OF_HOST_MEMORY); }
	memcpy(words, code, bytes);
	b->c = (Ctx *) (uintptr_t) ctx;
	b->words = words;
	b->bytes = bytes;
	if (nspec) memcpy(b->spec, spec, nspec * 4);
	b->nspec = (uint32_t) nspec;
	b->subgroup = subgroup;
	b->flags = flags;
	/* compilers go deep: as much stack as Linux gives a thread */
#ifdef _WIN32
	b->thread = CreateThread(NULL, 8 << 20, build_there, b, STACK_SIZE_PARAM_IS_A_RESERVATION, NULL);
	b->busy = b->thread != NULL;
#else
	b->busy = !pthread_create(&b->thread, NULL, build_there, b);
#endif
	if (!b->busy) {
		build(b);
		free(b->words);
		b->words = NULL;
	}
	return (uint64_t) (uintptr_t) b;
}

void yue_vk_pipeline_free(uint64_t ctx, uint64_t p) {
	Pipeline *b = ready(p);
	vkDestroyPipeline(((Ctx *) (uintptr_t) ctx)->device, b->made, NULL);
	free(b);
}

/* Whether `name` has `part` in it, which is in small letters. */
static int speaks_of(const char *name, const char *part) {
	for (; *name; name++) {
		size_t i = 0;
		while (part[i] && (name[i] | (name[i] >= 'A' && name[i] <= 'Z' ? 32 : 0)) == part[i]) i++;
		if (!part[i]) return 1;
	}
	return 0;
}

/* The registers the driver's compiler gave the shader, and the memory it keeps in place of more, in the driver's own
   words: "SPILLS scratchMemUsageInBytes 384, numUsedVgprs 256". Nothing if it does not tell, or was not asked to
   when the GPU was opened. */
void yue_vk_vitals(uint64_t ctx, uint64_t p, uint8_t *out, uint64_t n) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	char *text = (char *) out;
	if (!n) return;
	text[0] = 0;
	const Pipeline *b = ready(p);
	if (!c->vitals || b->result) return;
	PFN_vkGetPipelineExecutablePropertiesKHR parts = (PFN_vkGetPipelineExecutablePropertiesKHR) vkGetDeviceProcAddr(c->device, "vkGetPipelineExecutablePropertiesKHR");
	PFN_vkGetPipelineExecutableStatisticsKHR tell = (PFN_vkGetPipelineExecutableStatisticsKHR) vkGetDeviceProcAddr(c->device, "vkGetPipelineExecutableStatisticsKHR");
	VkPipelineInfoKHR pi = { VK_STRUCTURE_TYPE_PIPELINE_INFO_KHR, NULL, b->made };
	uint32_t np = 0;
	if (!parts || !tell || parts(c->device, &pi, &np, NULL)) return;
	char told[400] = "";
	size_t at = 0;
	int spills = 0;
	for (uint32_t i = 0; i < np; i++) {
		VkPipelineExecutableInfoKHR xi = { VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_INFO_KHR, NULL, b->made, i };
		uint32_t ns = 0;
		if (tell(c->device, &xi, &ns, NULL)) continue;
		VkPipelineExecutableStatisticKHR *s = calloc(ns + 1, sizeof *s);
		if (!s) return;
		for (uint32_t j = 0; j < ns; j++) s[j].sType = VK_STRUCTURE_TYPE_PIPELINE_EXECUTABLE_STATISTIC_KHR;
		if (tell(c->device, &xi, &ns, s)) ns = 0;
		for (uint32_t j = 0; j < ns && at < sizeof told - 1; j++) {
			/* AMD's driver also tells how many registers there are, which is the same for all */
			const int memory = speaks_of(s[j].name, "scratch") || speaks_of(s[j].name, "spill");
			if (!memory && (!speaks_of(s[j].name, "gpr") || speaks_of(s[j].name, "physical") || speaks_of(s[j].name, "available"))) continue;
			if (s[j].format == VK_PIPELINE_EXECUTABLE_STATISTIC_FORMAT_FLOAT64_KHR) continue;
			const unsigned long long v = s[j].format == VK_PIPELINE_EXECUTABLE_STATISTIC_FORMAT_BOOL32_KHR ? s[j].value.b32 : s[j].value.u64;
			if (memory && v) spills = 1;
			at += (size_t) snprintf(told + at, sizeof told - at, "%s%s %llu", at ? ", " : "", s[j].name, v);
		}
		free(s);
	}
	if (at) snprintf(text, n, "%s%s", spills ? "SPILLS " : "", told);
}

/* Commands recorded once, to run as often as wanted. */
typedef struct {
	VkCommandBuffer cb;
	VkQueryPool stamps;
	uint32_t count;
	/* why a shader of theirs did not build */
	VkResult unbuilt;
} Commands;

uint64_t yue_vk_begin(uint64_t ctx, uint32_t stamps) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	Commands *k = calloc(1, sizeof *k);
	VkCommandBufferAllocateInfo ai = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, NULL, c->pool, VK_COMMAND_BUFFER_LEVEL_PRIMARY, 1 };
	VkResult r = vkAllocateCommandBuffers(c->device, &ai, &k->cb);
	if (r) { free(k); return failed("no command buffer", r); }
	VkQueryPoolCreateInfo qi = { VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO, NULL, 0, VK_QUERY_TYPE_TIMESTAMP, stamps, 0 };
	r = vkCreateQueryPool(c->device, &qi, NULL, &k->stamps);
	if (r) { vkFreeCommandBuffers(c->device, c->pool, 1, &k->cb); free(k); return failed("no query pool", r); }
	k->count = stamps;
	VkCommandBufferBeginInfo bi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, NULL, 0, NULL };
	vkBeginCommandBuffer(k->cb, &bi);
	vkCmdResetQueryPool(k->cb, k->stamps, 0, stamps);
	return (uint64_t) (uintptr_t) k;
}

void yue_vk_stamp(uint64_t commands, uint32_t at) {
	Commands *k = (Commands *) (uintptr_t) commands;
	vkCmdWriteTimestamp(k->cb, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, k->stamps, at);
}

/* All shader writes before it are seen by all shader reads and writes after it, and by the processor. */
void yue_vk_barrier(uint64_t commands, uint32_t host) {
	Commands *k = (Commands *) (uintptr_t) commands;
	VkMemoryBarrier b = { VK_STRUCTURE_TYPE_MEMORY_BARRIER, NULL, VK_ACCESS_SHADER_WRITE_BIT, host ? VK_ACCESS_HOST_READ_BIT | VK_ACCESS_HOST_WRITE_BIT : VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT };
	vkCmdPipelineBarrier(k->cb, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, host ? VK_PIPELINE_STAGE_HOST_BIT : VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, 0, 1, &b, 0, NULL, 0, NULL);
}

/* `binds` holds buffer, offset and range for each of `nbinds` slots. */
void yue_vk_dispatch(uint64_t ctx, uint64_t commands, uint64_t pipeline, const uint8_t *push, uint64_t push_bytes, const uint64_t *binds, uint64_t nbinds, uint32_t x, uint32_t y, uint32_t z) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	Commands *k = (Commands *) (uintptr_t) commands;
	VkDescriptorBufferInfo info[SLOTS];
	VkWriteDescriptorSet w[SLOTS];
	uint32_t n = nbinds < SLOTS ? (uint32_t) nbinds : SLOTS;
	for (uint32_t i = 0; i < n; i++) {
		info[i] = (VkDescriptorBufferInfo) { (VkBuffer) binds[3 * i], binds[3 * i + 1], binds[3 * i + 2] };
		w[i] = (VkWriteDescriptorSet) { VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, NULL, VK_NULL_HANDLE, i, 0, 1, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, NULL, &info[i], NULL };
	}
	const Pipeline *b = ready(pipeline);
	if (b->result) { k->unbuilt = b->result; return; }
	vkCmdBindPipeline(k->cb, VK_PIPELINE_BIND_POINT_COMPUTE, b->made);
	if (n) c->push(k->cb, VK_PIPELINE_BIND_POINT_COMPUTE, c->layout, 0, n, w);
	if (push_bytes) vkCmdPushConstants(k->cb, c->layout, VK_SHADER_STAGE_COMPUTE_BIT, 0, (uint32_t) push_bytes, push);
	vkCmdDispatch(k->cb, x, y, z);
}

uint64_t yue_vk_end(uint64_t commands) {
	Commands *k = (Commands *) (uintptr_t) commands;
	VkResult r = vkEndCommandBuffer(k->cb);
	if (k->unbuilt) return failed("a shader did not build", k->unbuilt);
	return r ? failed("the commands could not be recorded", r) : 1;
}

void yue_vk_forget(uint64_t ctx, uint64_t commands) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	Commands *k = (Commands *) (uintptr_t) commands;
	vkDestroyQueryPool(c->device, k->stamps, NULL);
	vkFreeCommandBuffers(c->device, c->pool, 1, &k->cb);
	free(k);
}

static uint64_t submit(Ctx *c, VkCommandBuffer cb) {
	uint64_t after = c->submitted + 1;
	VkTimelineSemaphoreSubmitInfo ti = { VK_STRUCTURE_TYPE_TIMELINE_SEMAPHORE_SUBMIT_INFO, NULL, 0, NULL, 1, &after };
	VkSubmitInfo si = { VK_STRUCTURE_TYPE_SUBMIT_INFO, &ti, 0, NULL, NULL, 1, &cb, 1, &c->timeline };
	VkResult r = vkQueueSubmit(c->queue, 1, &si, VK_NULL_HANDLE);
	if (r) return failed("the GPU took no work", r);
	c->submitted = after;
	return after;
}

/* Hands commands over. They start in order, and wait for what was handed over before at their first barrier. Gives the count the timeline has when
   they are done, or 0. */
uint64_t yue_vk_submit(uint64_t ctx, uint64_t commands) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	/* what a copy or a fill that never ran left behind is not to be worked with */
	if (c->unmoved) return failed("the GPU could not move memory", 0);
	return submit(c, ((Commands *) (uintptr_t) commands)->cb);
}

/* Copies and fills on the GPU, in order with the commands handed over: after all before them, and before all that
   follow. `list` holds buffer and offset to read from, buffer and offset to write to, and bytes for each; without a
   buffer to read from the offset is the word to fill with. None may touch what another writes. With `host` the
   processor sees the result once it has waited. Gives the count the timeline has when they are done, or 0; then
   no later commands are taken. */
uint64_t yue_vk_move(uint64_t ctx, const uint64_t *list, uint64_t n, uint32_t host) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	if (c->unmoved) return failed("the GPU could not move memory", 0);
	c->unmoved = 1;
	uint32_t k = 0;
	for (uint32_t i = 1; i < MOVERS; i++) if (c->moves[i] < c->moves[k]) k = i;
	if (c->moves[k] && !yue_vk_wait(ctx, c->moves[k], 0)) return 0;
	VkCommandBuffer cb = c->movers[k];
	VkCommandBufferBeginInfo bi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, NULL, VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT, NULL };
	VkResult r = vkBeginCommandBuffer(cb, &bi);
	if (r) return failed("the GPU could not move memory", r);
	const VkPipelineStageFlags work = VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_TRANSFER_BIT;
	const VkAccessFlags moves = VK_ACCESS_TRANSFER_READ_BIT | VK_ACCESS_TRANSFER_WRITE_BIT;
	VkMemoryBarrier before = { VK_STRUCTURE_TYPE_MEMORY_BARRIER, NULL, VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_TRANSFER_WRITE_BIT, moves };
	vkCmdPipelineBarrier(cb, work, VK_PIPELINE_STAGE_TRANSFER_BIT, 0, 1, &before, 0, NULL, 0, NULL);
	for (uint64_t i = 0; i < n; ) {
		const uint64_t *m = list + 5 * i++;
		if (!m[0]) { vkCmdFillBuffer(cb, (VkBuffer) m[2], m[3], m[4], (uint32_t) m[1]); continue; }
		/* those between the same two buffers go together */
		VkBufferCopy part[64];
		uint32_t parts = 0;
		part[parts++] = (VkBufferCopy) { m[1], m[3], m[4] };
		for (; i < n && parts < 64 && list[5 * i] == m[0] && list[5 * i + 2] == m[2]; i++) part[parts++] = (VkBufferCopy) { list[5 * i + 1], list[5 * i + 3], list[5 * i + 4] };
		vkCmdCopyBuffer(cb, (VkBuffer) m[0], (VkBuffer) m[2], parts, part);
	}
	VkMemoryBarrier after = { VK_STRUCTURE_TYPE_MEMORY_BARRIER, NULL, VK_ACCESS_TRANSFER_WRITE_BIT, moves | VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT | (host ? VK_ACCESS_HOST_READ_BIT : 0) };
	vkCmdPipelineBarrier(cb, VK_PIPELINE_STAGE_TRANSFER_BIT, work | (host ? VK_PIPELINE_STAGE_HOST_BIT : 0), 0, 1, &after, 0, NULL, 0, NULL);
	r = vkEndCommandBuffer(cb);
	if (r) return failed("the GPU could not move memory", r);
	uint64_t value = submit(c, cb);
	if (!value) return 0;
	c->unmoved = 0;
	c->moves[k] = c->moved = value;
	return value;
}

/* Waits for a count of the timeline: asks all the time for `spin` microseconds, then sleeps. */
uint64_t yue_vk_wait(uint64_t ctx, uint64_t value, uint64_t spin) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	VkResult r;
	if (spin) {
		uint64_t from = now_us();
		for (;;) {
			uint64_t now = 0;
			r = vkGetSemaphoreCounterValue(c->device, c->timeline, &now);
			if (r) return failed("the GPU stopped", r);
			if (now >= value) return 1;
			if (now_us() - from > spin) break;
		}
	}
	VkSemaphoreWaitInfo wi = { VK_STRUCTURE_TYPE_SEMAPHORE_WAIT_INFO, NULL, 0, 1, &c->timeline, &value };
	r = vkWaitSemaphores(c->device, &wi, UINT64_MAX);
	return r ? failed(r == VK_ERROR_DEVICE_LOST ? "the GPU stopped: the driver gave it up, or it worked too long on one piece" : "the GPU stopped", r) : 1;
}

/* The nanoseconds at which each stamp was passed, for commands that are done. */
uint64_t yue_vk_stamps(uint64_t ctx, uint64_t commands, uint64_t *out, uint64_t n) {
	Ctx *c = (Ctx *) (uintptr_t) ctx;
	Commands *k = (Commands *) (uintptr_t) commands;
	if (n > k->count) n = k->count;
	VkResult r = vkGetQueryPoolResults(c->device, k->stamps, 0, (uint32_t) n, n * 8, out, 8, VK_QUERY_RESULT_64_BIT | VK_QUERY_RESULT_WAIT_BIT);
	if (r) return failed("no times", r);
	/* counted from the first: the GPU's own count can be past what a double holds */
	uint64_t zero = n ? out[0] : 0;
	for (uint64_t i = 0; i < n; i++) out[i] = out[i] > zero ? (uint64_t) ((double) (out[i] - zero) * c->properties.limits.timestampPeriod) : 0;
	return 1;
}

#else
#include <stdint.h>
#include <string.h>
void yue_vk_trouble(uint8_t *out, uint64_t n) { strncpy((char *) out, "the Vulkan engine is for Linux and Windows", n); }
uint64_t yue_vk_open(uint32_t index, uint32_t vitals) { (void) index; (void) vitals; return 0; }
#define NOTHING(name, ...) uint64_t name(__VA_ARGS__) { return 0; }
NOTHING(yue_vk_close, uint64_t a)
NOTHING(yue_vk_name, uint64_t a, uint8_t *b, uint64_t c)
NOTHING(yue_vk_fact, uint64_t a, uint32_t b)
NOTHING(yue_vk_buffer, uint64_t a, uint64_t b, uint32_t c, uint64_t *d)
NOTHING(yue_vk_free, uint64_t a, uint64_t b, uint64_t c)
NOTHING(yue_vk_pipeline, uint64_t a, const uint8_t *b, uint64_t c, const uint32_t *d, uint64_t e, uint32_t f, uint32_t g)
NOTHING(yue_vk_pipeline_free, uint64_t a, uint64_t b)
NOTHING(yue_vk_vitals, uint64_t a, uint64_t b, uint8_t *c, uint64_t d)
NOTHING(yue_vk_begin, uint64_t a, uint32_t b)
NOTHING(yue_vk_stamp, uint64_t a, uint32_t b)
NOTHING(yue_vk_barrier, uint64_t a, uint32_t b)
NOTHING(yue_vk_dispatch, uint64_t a, uint64_t b, uint64_t c, const uint8_t *d, uint64_t e, const uint64_t *f, uint64_t g, uint32_t h, uint32_t i, uint32_t j)
NOTHING(yue_vk_end, uint64_t a)
NOTHING(yue_vk_forget, uint64_t a, uint64_t b)
NOTHING(yue_vk_submit, uint64_t a, uint64_t b)
NOTHING(yue_vk_wait, uint64_t a, uint64_t b, uint64_t c)
NOTHING(yue_vk_move, uint64_t a, const uint64_t *b, uint64_t c, uint32_t d)
NOTHING(yue_vk_stamps, uint64_t a, uint64_t b, uint64_t *c, uint64_t d)
#endif
