cmake_minimum_required(VERSION 3.20)
project(loots_wasm C CXX)

# Native cubiomes/loots engine compiled with Emscripten to a single-threaded
# WebAssembly module. The JSON/C ABI layer (aio_call/aio_free) is unchanged;
# only the two tile worker pools have an inline single-thread path.
if (NOT EMSCRIPTEN)
  message(FATAL_ERROR "Configure with Emscripten.cmake (emcmake cmake) to build the WASM engine.")
endif()

set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# aio_call catches C++ std::exception/Napi::Error thrown by addon/loots code
# and turns them into {ok:false,error} envelopes. Every C++ TU that may throw
# across a boundary (including loots) must emit unwind metadata, and the final
# link must enable Emscripten's exception catching rather than aborting.
add_compile_options(-fexceptions)

set(CUBI "${CMAKE_SOURCE_DIR}/../tools/cubiomes")
set(LOOTS "${CMAKE_SOURCE_DIR}/../tools/loots")
set(LOOTS_BUILD_CLI OFF CACHE BOOL "" FORCE)
set(LOOTS_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LOOTS_WITH_INTERNAL_CUBIOMES OFF CACHE BOOL "" FORCE)
add_subdirectory("${LOOTS}" "${CMAKE_BINARY_DIR}/loots")

set(CUBI_ROOT_SOURCES
  finders.c carver.c generator.c layers.c biomenoise.c biomes.c noise.c
  terrainnoise.c util.c xrms.c sin.c
)
set(CUBI_SOURCES "")
foreach(src ${CUBI_ROOT_SOURCES})
  list(APPEND CUBI_SOURCES "${CUBI}/${src}")
endforeach()
list(APPEND CUBI_SOURCES "${CMAKE_CURRENT_SOURCE_DIR}/cubiomes263_compat.c")
set(CUBI_FEATURES
  "${CUBI}/features/abandoned_camp.c"
  "${CUBI}/features/end_city.c"
  "${CUBI}/features/fortress.c"
  "${CUBI}/features/mineshaft.c"
  "${CUBI}/features/ocean_ruin.c"
  "${CUBI}/features/overworld_fossil.c"
  "${CUBI}/features/stronghold.c"
)
list(APPEND CUBI_SOURCES ${CUBI_FEATURES})

add_library(cubiomes_objs OBJECT ${CUBI_SOURCES})
target_include_directories(cubiomes_objs PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
target_include_directories(cubiomes_objs PUBLIC "${CUBI}")
target_compile_options(cubiomes_objs PRIVATE
  -O3 -DNDEBUG -fwrapv
  -ffp-contract=off -fno-lto
  -ffunction-sections -fdata-sections
)

set(ALLINONE_BINDING_SOURCES aio_capi.cpp napi_shim/napi_impl.cpp)
set(ALLINONE_BINDING_INCLUDES "${CMAKE_CURRENT_SOURCE_DIR}/napi_shim")

add_executable(allinone_wasm
  addon.cpp
  map_service.cpp
  terrain_map.cpp
  trial_detail.cpp
  stronghold_detail.cpp
  ${ALLINONE_BINDING_SOURCES}
)
target_include_directories(allinone_wasm PRIVATE
  ${ALLINONE_BINDING_INCLUDES}
  "${CMAKE_CURRENT_SOURCE_DIR}/../tools"
  "${CUBI}"
)
target_compile_options(allinone_wasm PRIVATE
  -O3 -DNDEBUG -fwrapv -fexceptions -fno-lto
  -ffunction-sections -fdata-sections
  -include "${CMAKE_CURRENT_SOURCE_DIR}/pre_cubiomes.h"
)
target_link_libraries(allinone_wasm PRIVATE cubiomes_objs loots)

# No pthreads / SharedArrayBuffer: the module runs inside one Web Worker and
# therefore works from any ordinary static host, including file CDNs that do
# not send COOP/COEP headers. The JS host executes one RPC at a time.
target_link_options(allinone_wasm PRIVATE
  -O3
  -fexceptions
  -sDISABLE_EXCEPTION_CATCHING=0
  --no-entry
  -sMODULARIZE=1
  -sEXPORT_NAME=createAioEngine
  -sENVIRONMENT=web,worker,node
  -sALLOW_MEMORY_GROWTH=1
  -sINITIAL_MEMORY=268435456
  -sMAXIMUM_MEMORY=2147483648
  -sSTACK_SIZE=16777216
  -sEXPORTED_FUNCTIONS=['_aio_call','_aio_free','_aio_abi_version','_malloc','_free']
  -sEXPORTED_RUNTIME_METHODS=['ccall','cwrap','UTF8ToString','stringToNewUTF8','HEAPU8']
  -sEXCEPTION_STACK_TRACES=0
  -sNO_EXIT_RUNTIME=1
)
set_target_properties(allinone_wasm PROPERTIES OUTPUT_NAME "aio_engine")
